'use strict';
// PostgreSQL jetable sans réseau, avec identité, suivi et réservations Hôtel de #455 armés, puis les deux contrats
// du poste. Vrai code Edge ; GoTrue simulé et postgres.js remplacé par psql. Deux établissements fictifs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {employeeDatabase,manager,receiver,venue,otherVenue,table,room,lit,root} = require('./rm-employee-service-support.cjs');
const {installBaseline} = require('./lf366-optional-ranks.cjs');
const {uid} = require('./rm012-support.cjs');
const identity = 'supabase/proposals/lf366-hotel-reception-pin/', post = 'supabase/proposals/lf366-hotel-reception-post/';
const project = 'https://lykoybacslvmhtzftqsf.supabase.co', edgeUrl = project+'/functions/v1/rm-hotel-reception';
const managerOrigin = 'https://dev.livefloor.fr', stationOrigin = 'https://hotel-pin.example.invalid';
const gateway = 'rm_hotel_reception_gateway', otherManager = uid(76);
const sessions = {[manager]:uid(71),[otherManager]:uid(74),[receiver]:uid(73)};
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const unhex = value => `decode(${lit(value)},'hex')`;
const pack = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = user => pack({alg:'fixture'})+'.'+pack({sub:user,session_id:sessions[user]})+'.fixture';

async function hotelPostFixture() {
  const db = await employeeDatabase(), {ok,sql} = db;
  try {
    await installBaseline(db);
    const routing = read('supabase/proposals/rm-service-rooms/full-release.PROPOSAL.sql');
    for (const name of ['private.acquire_table_hold','private.acquire_table_hold_v2','private.confirm_reservation','public.booking_draft_v3','private.update_reservation_v4','private.rm015_slot']) {
      const start = routing.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`), end = routing.indexOf('$function$;',start);
      assert.ok(start>=0 && end>start,name);
      await ok(routing.slice(start,end+'$function$;'.length));
    }
    const reception = read('supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql');
    await ok(reception.slice(0,reception.indexOf('create function private.rm_reception_state_v1('))+reception.slice(reception.indexOf('-- Consignes :')));
    for (const part of ['v2','sync-marker']) await ok(read(`supabase/proposals/rm-lf-ops-p0-accompagne/shared-claims-${part}.PROPOSAL.sql`));
    await ok(read('supabase/migrations/20261228140000_lfops_deterministic_conflicts.sql'));
    await ok(`create schema if not exists extensions;create extension if not exists pgcrypto with schema extensions;
      delete from public.reservations where restaurant_id in (${lit(venue)},${lit(otherVenue)});
      insert into auth.users(id) values(${lit(otherManager)});
      insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values(${lit(otherManager)},${lit(otherVenue)},'Autre responsable fictif','fb_admin',true);
      insert into auth.sessions(id,user_id) values ${Object.entries(sessions).map(([user,id])=>`(${lit(id)},${lit(user)})`).join(',')};
      insert into public.restaurant_rooms(id,restaurant_id,name) values(${lit(room(10))},${lit(otherVenue)},'Salle voisine');
      insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats) values(${lit(table(26))},${lit(otherVenue)},${lit(room(10))},'Table 26',12);`);
    for (const file of ['pin-v1','desk-v1','desk-v1.ARM','booking-v1','booking-v1.ARM']) await ok(read(`${identity}hotel-reception-${file}.PROPOSAL.sql`));
    const both = `(${lit(venue)},true),(${lit(otherVenue)},true)`;
    await ok(['venues','desk_venues','booking_venues'].map(t=>`insert into hotel_reception_private.${t} values${both};`).join(''));

    await ok(`update public.restaurant_hours set lunch_start='12:00',lunch_end='14:30',dinner_start='19:00',dinner_end='22:00',
      weekly_schedule=(select jsonb_object_agg(d,'{"lunch":{"enabled":true,"start":"12:00","end":"14:30"},"dinner":{"enabled":true,"start":"19:00","end":"22:00"}}'::jsonb)
        from unnest(array['monday','tuesday','wednesday','thursday','friday','saturday','sunday']) d) where restaurant_id=${lit(venue)};`);
    const state = {error:null};
    const call = async (name,args) => {
      const result = await sql(`begin;set local role ${gateway};select ${name}(${args.join(',')});commit;`);
      if (result.code!==0) { state.error = result.stderr.match(/^ERROR:\s+([0-9A-Z]{5}):/m)?.[1] ?? result.stderr; throw Error(name+' '+state.error); }
      return JSON.parse(result.stdout.trim().split('\n').at(-1));
    };
    const h = 'hotel_reception_private.', r = 'hotel_reception_roster_private.', d = 'hotel_reception_device_private.';
    const connector = {
      manage:(a,s,op,id,label,proof)=>call(h+'manage',[a,s,op,id,label].map(lit).concat(unhex(proof))),
      pair:x=>call(h+'pair',[unhex(x)]), open:(p,id,proof)=>call(h+'open_session',[unhex(p),lit(id),unhex(proof)]),
      session:(p,t)=>call(h+'session_state',[unhex(p),unhex(t)]), close:(p,t)=>call(h+'close_session',[unhex(p),unhex(t)]),
      desk:(p,t,action)=>call(h+'desk_read_v1',[unhex(p),unhex(t),lit(action)]),
      booking:(p,t,action,key,input)=>call(h+'desk_booking_v1',[unhex(p),unhex(t),lit(action),lit(key),lit(JSON.stringify(input))+'::jsonb']),
      bookingRights:(a,s,id,rights)=>call(h+'booking_rights_v1',[lit(a),lit(s),lit(id),rights?`string_to_array(${lit(rights.join(','))},',')`:'null']),
      postProfiles:(a,s,id,list)=>call(r+'post_profiles_v1',[lit(a),lit(s),lit(id),list?`string_to_array(${lit(list.join(','))},',')::uuid[]`:'null']),
      roster:p=>call(r+'roster_v1',[unhex(p)]), openListed:(p,id,proof)=>call(r+'open_v1',[unhex(p),lit(id),unhex(proof)]),
      pairDevice:(c,k)=>call(d+'pair_v1',[unhex(c),unhex(k)]), deviceKey:id=>call(d+'key_v1',[lit(id)]),
      deviceResume:(id,k,c,e)=>call(d+'resume_v1',[lit(id),unhex(k),unhex(c),lit(e)]),
    };
    const base = await import('../../'+identity+'edge.mjs'), wrapped = await import('../../'+post+'edge-post.mjs');
    // Même forme que postgres.js : chaque texte SQL de l'Edge est préparé puis exécuté tel quel, valeurs liées à part.
    const connect = () => ({begin:body=>{
      const lines = []; let result = null;
      return body({unsafe:async (statement,values)=>{
        if (!values) { lines.push(statement+';'); return []; }
        const reply = await sql(`begin;${lines.join('')}prepare edge_call as ${statement};execute edge_call(${values.map(lit).join(',')});commit;`);
        if (reply.code!==0) { state.error = reply.stderr; throw Object.assign(Error('SQL'),{code:reply.stderr.match(/^ERROR:\s+([0-9A-Z]{5}):/m)?.[1]}); }
        result = JSON.parse(reply.stdout.trim().split('\n').at(-1)); return [{result}];
      }});
    }});
    const users = new Map(Object.keys(sessions).map(user=>['Bearer '+token(user),user]));
    const gotrue = async (url,options)=>{
      assert.equal(String(url),project+'/auth/v1/user');
      const id = users.get(options.headers.Authorization);
      return id ? Response.json({id,is_anonymous:false}) : Response.json({}, {status:403});
    };
    const verifyManager = base.hotelReceptionVerifyManager({project,publishableKey:'fixture-only',fetcher:gotrue});
    const config = {enabled:true,deskEnabled:true,bookingEnabled:true,managerOrigin,stationOrigin,pepper:'2'.repeat(64),verifyManager,db:connector,
      rosterEnabled:true,deviceEnabled:true,stationPage:stationOrigin+'/reception-hotel-dev.html'};
    // Entrée function/index.ts exécutée telle quelle : seuls Deno, postgres.js et GoTrue sont remplacés.
    const env = {RM_HOTEL_RECEPTION_GATEWAY:'protected-dev',RM_HOTEL_RECEPTION_DESK:'on',RM_HOTEL_RECEPTION_BOOKING:'on',RM_HOTEL_RECEPTION_POST:'on',
      RM_HOTEL_RECEPTION_MANAGER_ORIGIN:managerOrigin,RM_HOTEL_RECEPTION_STATION_ORIGIN:stationOrigin,RM_HOTEL_RECEPTION_STATION_PAGE:config.stationPage,
      RM_HOTEL_RECEPTION_PIN_PEPPER:'2'.repeat(64),SUPABASE_URL:project,SUPABASE_ANON_KEY:'fixture-only',
      RM_HOTEL_RECEPTION_DATABASE_URL:'postgresql://rm_hotel_reception_login:fixture-only@db.lykoybacslvmhtzftqsf.supabase.co:5432/postgres'};
    const runtime = await import('../../'+post+'edge-runtime.mjs');
    const serve = (changes = {}) => {
      const values = {...env,...changes}, opened = []; let handler = null;
      const source = require('node:module').stripTypeScriptTypes(read(post+'function/index.ts')).replace(/^import .*$/gm,'');
      new Function('postgres','hotelReceptionRuntime','Deno',source)((url,options)=>{ opened.push([url,options]); return connect(); },
        options=>runtime.hotelReceptionRuntime({...options,fetcher:gotrue}),{env:{get:name=>values[name]},serve:fn=>{ handler = fn; }});
      return Object.assign(handler,{opened});
    };
    const install = async () => { for (const name of ['roster','device']) await ok(read(`${post}${name}-v1.PROPOSAL.sql`)); };
    return {db,ok,sql,read,state,config,install,handler:wrapped.hotelReceptionPostHandler(config),wrapped,base,runtime,serve};
  } catch (error) { await db.stop(); throw error; }
}
module.exports = {hotelPostFixture,identity,post,edgeUrl,managerOrigin,stationOrigin,gateway,manager,otherManager,receiver,venue,otherVenue,token,lit,root};
