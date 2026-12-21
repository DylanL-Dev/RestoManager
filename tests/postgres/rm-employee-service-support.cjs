'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {randomBytes,randomInt,createHash} = require('node:crypto');
const {start,uid,rid,booking,lit} = require('./rm012-support.cjs');
const {buildExpressReleaseSql} = require('../../scripts/prepare-rm-release-03b.cjs');
const root = path.resolve(__dirname,'../..');
const station = n=>uid(n+40);
const table = n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const room = n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const manager = uid(39);
const receiver = uid(38);
const venue = rid(8);
const otherVenue = rid(9);
const guest = n=>booking(n+20);
const projectDir = 'supabase/proposals/rm-release-05-employee-isolation/';
const read = file=>fs.readFileSync(path.join(root,file),'utf8');

function token() { return randomBytes(32).toString('hex'); }
function jwt() { return [token(),token(),token()].join('.'); }
function acquirePins() {
  const values = new Set();
  while (values.size < 3) values.add(String(randomInt(10000)).padStart(4,'0'));
  return [...values];
}
const hash = value => createHash('sha256').update(value).digest('hex');
const hex = value=>value == null ? 'null' : `decode(${lit(value)},'hex')`;

async function employeeDatabase() {
  const db = await start();
  try {
    const apply = file=>db.ok(read(file));
    await apply('supabase/migrations/20261113153000_rm005_walkin_weekly_server_dev.sql');
    await apply('supabase/migrations/20261113164500_rm005_weekly_helper_writer_grant_dev.sql');
    await db.ok(buildExpressReleaseSql());
    const baseRoom = 'private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)';
    const previous = await db.ok(`select pg_get_functiondef(${lit(baseRoom)}::regprocedure)`);
    const match = 'if v_room is not null and exists (';
    assert.ok(previous.includes(match),'La fixture historique de confirmation est attendue');
    await db.ok(previous.replace(match,"if v_room is not null and not (v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes') and exists ("));
    await apply('supabase/proposals/rm-ops-engine/express-room-conflict-v1.PROPOSAL.sql');
    await apply('tests/postgres/rm-b3-dev-four-table-fixture.sql');
    await apply('supabase/proposals/rm-ops-engine/express-service-v2.PROPOSAL.sql');
    await apply('supabase/migrations/20261210104127_rm_livefloor_persistence_dev.sql');
    await apply('supabase/migrations/20261215084000_rm_livefloor_service_ranks_dev.sql');
    await apply(projectDir+'employee-isolation-v1.PROPOSAL.sql');
    await apply(projectDir+'employee-service-v1.PROPOSAL.sql');
    await apply(projectDir+'employee-sessions-v2.PROPOSAL.sql');
    await db.ok(`
      insert into public.restaurants(id,name) values(${lit(venue)},'Restaurant synthétique A'),(${lit(otherVenue)},'Restaurant synthétique B');
      update public.restaurant_hours set lunch_enabled=true,dinner_enabled=true,weekly_schedule=(
        select jsonb_object_agg(d,jsonb_build_object(
          'lunch',jsonb_build_object('enabled',true,'start','05:00','end','17:59'),
          'dinner',jsonb_build_object('enabled',true,'start','18:00','end','23:59')))
        from unnest(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday']) d
      ) where restaurant_id in (${lit(venue)},${lit(otherVenue)});

      insert into auth.users(id) values(${lit(manager)}),(${lit(receiver)}),(${lit(station(1))}),(${lit(station(2))}),(${lit(station(3))});
      insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values
        (${lit(manager)},${lit(venue)},'Responsable synthétique','fb_admin',true),
        (${lit(receiver)},${lit(venue)},'Réception synthétique','reception',true);
      insert into employee_isolation_private.employee_module(restaurant_id) values(${lit(venue)}),(${lit(otherVenue)});
      insert into employee_isolation_private.employee_post_pool(auth_user,restaurant_id) values
        (${lit(station(1))},${lit(venue)}),(${lit(station(2))},${lit(venue)}),(${lit(station(3))},${lit(otherVenue)});
      insert into public.restaurant_rooms(id,restaurant_id,name) values
        (${lit(room(8))},${lit(venue)},'Salle A'),(${lit(room(9))},${lit(venue)},'Salle B');
      insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats) values
        (${lit(table(21))},${lit(venue)},${lit(room(8))},'Table 21',4),
        (${lit(table(22))},${lit(venue)},${lit(room(9))},'Table 22',4),
        (${lit(table(23))},${lit(venue)},${lit(room(9))},'Table 23',4);
      insert into public.live_floor_service_ranks(restaurant_id,service_day,service_key,revision,sections)
        select ${lit(venue)},service_day,service_key,1,jsonb_build_array(
          jsonb_build_object('id','rang-a','name','A','color','#e9b872','tables',jsonb_build_array(${lit(table(21))})),
          jsonb_build_object('id','rang-b','name','B','color','#4fd8e8','tables',jsonb_build_array(${lit(table(22))},${lit(table(23))})))
        from employee_isolation_private.service_at(${lit(venue)},clock_timestamp());
      insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,status,walkin_type,seated_at)
        select n.id,${lit(venue)},n.name,2,stamp,greatest(stamp+interval '60 minutes',clock_timestamp()+interval '30 minutes'),n.status,n.walk,
          case when n.status='seated' then stamp else null end
        from employee_isolation_private.service_at(${lit(venue)},clock_timestamp()) svc
        cross join lateral (select least((svc.service_day + time '23:50') at time zone 'Europe/Paris',
          greatest(svc.starts_at + interval '1 hour',clock_timestamp()-interval '5 minutes')) stamp) as ref
        cross join (values
          (${lit(guest(1))}::uuid,'Réservation synthétique A','confirmed',null),
          (${lit(guest(2))}::uuid,'Réservation synthétique B','confirmed',null),
          (${lit(guest(3))}::uuid,'Passage synthétique B','seated','exterieur'),
          (${lit(guest(4))}::uuid,'Dossier mixte','confirmed',null),
          (${lit(guest(5))}::uuid,'Dossier sans table','confirmed',null)) n(id,name,status,walk);
      insert into public.reservation_tables(reservation_id,restaurant_id,table_id) values
        (${lit(guest(1))},${lit(venue)},${lit(table(21))}),
        (${lit(guest(2))},${lit(venue)},${lit(table(22))}),
        (${lit(guest(3))},${lit(venue)},${lit(table(23))}),
        (${lit(guest(4))},${lit(venue)},${lit(table(21))}),
        (${lit(guest(4))},${lit(venue)},${lit(table(23))});
      insert into public.fb_reservation_alerts(reservation_id,guest_name,party_size,starts_at,restaurant_id)
        select id,guest_name,party_size,starts_at,restaurant_id from public.reservations where restaurant_id=${lit(venue)};
    `);
    // Use the same functions, parameter types and private database role as the Edge adapter.
    // The test transport uses a network-disabled PostgreSQL container rather than a hosted DSN.
    const run = async (fn,args,isVoid=false)=>{
      const result = await db.sql(`begin;set local role rm_employee_isolation_service;
        select employee_isolation_private.${fn}(${args.join(',')});commit;`);
      if (result.code !== 0) throw Error(`Fixture SQL failed: ${fn}`);
      return isVoid ? null : JSON.parse(result.stdout.trim().split('\n').at(-1));
    };
    const database = {
      pair:proof=>run('redeem_post',[hex(proof)]),
      profiles:p=>run('list_profiles',[hex(p)]),
      open:(p,id,proof)=>run('open_session',[hex(p),lit(id),hex(proof)]),
      close:(p,t)=>run('close_session',[hex(p),hex(t)],true),
      snapshot:(p,t)=>run('snapshot',[hex(p),hex(t)]),
      reassignment:(p,t,id,version,destination)=>run('reassignment',[hex(p),hex(t),lit(id),lit(version),lit(destination)]),
      action:(p,t,operation,id,version)=>run('act',[hex(p),hex(t),lit(operation),lit(id),lit(version)]),
      manage:(actor,operation,id,name,rank,address,proof,role=null)=>run('manage',[lit(actor),lit(operation),lit(id),lit(name),lit(rank),lit(address),hex(proof),lit(role)+'::text'])
    };
    return {...db,database,apply,enable:()=>db.ok(`update employee_isolation_private.employee_module set enabled=true where restaurant_id=${lit(venue)};`),
      rollbackSessions:()=>apply(projectDir+'employee-sessions-v2.ROLLBACK.sql'),
      rollback:()=>apply(projectDir+'employee-service-v1.ROLLBACK.sql')};
  } catch (error) {
    await db.stop();
    throw error;
  }
}
module.exports = {employeeDatabase,token,jwt,acquirePins,hash,hex,manager,receiver,venue,otherVenue,station,table,room,guest,lit,root};
