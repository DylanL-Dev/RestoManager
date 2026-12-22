// Offline generator only. Never executes SQL or connects to a DB. Its exact
// live DEV source hashes are a deployment precondition, not an authorization.
import {createHash} from 'node:crypto';
import {buildPortalRoomRaccord} from './portal-raccord.mjs';
const insertBefore=(before,statement)=>({before,after:`${statement}\n ${before}`});
const newGuard=(tenant,start,end,tables)=>`perform private.rm384_assert_new_booking_tables_v1(${tenant},${start},${end},${tables});`;
const existingGuard=(tenant,booking,tables)=>`perform private.rm384_assert_existing_tables_v1(${tenant},${booking},${tables});`;
const lock='perform private.lock_restaurant_mutation_v1();';
const tableLock='perform pg_advisory_xact_lock(hashtextextended(p_table_id::text,0));';
const staffOwner='resto_service_writer';
const staff='private.staff_restaurant()';
const route=(owner,hash,edits)=>Object.freeze({owner,hash,edits:edits&&Object.freeze(edits.map(Object.freeze))});
export const routes=Object.freeze({
 'private.acquire_table_hold':route(staffOwner,'863c4f6d61edbf21bd092b68a6856219',[insertBefore(tableLock,`${lock}\n ${newGuard(staff,'p_starts_at','p_ends_at','array[p_table_id]')}`)]),
 'private.acquire_table_hold_v2':route(staffOwner,'6067850714ad34ecfbc839a4e1ddc853',[insertBefore(tableLock,lock)]),
 'private.confirm_reservation':route(staffOwner,'b578d10e07bcb49988c32192e37d5d46',[insertBefore('-- Lock all table IDs in stable order: acquisition uses the same advisory lock.',`${lock}\n ${newGuard(staff,'p_starts_at','p_ends_at','p_table_ids')}`)]),
 'public.booking_draft_v3':route(staffOwner,'7393944162badd500a6c003daf9e5537',[
  {before:'private.ranked_booking_sets(null,null,p_guests,p_start,p_end)',after:`private.rm384_ranked_new_booking_sets_v1(${staff},null,null,p_guests,p_start,p_end)`},
  insertBefore('d.booking:=private.confirm_reservation_v3(p_name,p_room,d.guests,d.starts,d.ends,d.ids,d.lock_token,p_notes);',newGuard(staff,'d.starts','d.ends','d.ids')),
  insertBefore("deadline:=clock_timestamp()+interval '3 minutes';",newGuard(staff,'d.starts','d.ends','d.ids'))
 ]),
 'private.update_reservation_v4':route(staffOwner,'5950239496f4e8a4af87e60041d75c7a',[
  insertBefore('-- Serialize all mutations before rows, then lock the complete table set.',`perform private.rm384_assert_edit_tables_v1(${staff},p_reservation_id,p_party_size,p_starts_at,p_ends_at,p_table_ids);`)
 ]),
 // The employee caller already authenticates its post/rank and resolves p_venue.
 // Do not call staff_restaurant() here: it is intentionally a separate identity.
 'private.express_check_tables_v2':route(staffOwner,'72b695022d58938c2fcb84b11c4d15c7',[
  insertBefore('for table_id in select t from unnest(p_tables) t order by t loop',`perform pg_advisory_xact_lock(hashtextextended('restaurant-mutation-v1:'||p_venue::text,0));\n if p_exclude is null then\n  ${newGuard('p_venue','lower(p_span)','upper(p_span)','p_tables')}\n else\n  ${existingGuard('p_venue','p_exclude','p_tables')}\n end if;`)
 ]),
 'public.apply_smart_placement_v3':route('postgres','af6199a51def29c079abd87d53f96d11',[
  insertBefore('select t.seats into v_seats from public.restaurant_tables t',existingGuard('v_restaurant','v_entry.id','array[v_entry.to_table]'))
 ]),
 'public.apply_smart_placement_v4':route(staffOwner,'6caa5e9cfd57047e6ace67eb2bae79dc',[
  insertBefore('select t.seats,t.room_id into v_seats,v_to_room from public.restaurant_tables t',existingGuard('v_restaurant','v_entry.id','array[v_entry.to_table]'))
 ]),
 'public.move_seated_party_v1':route(staffOwner,'3c3c872dc1f00353a5e1aaf33ef2cb6e',[
  insertBefore('select t.seats into v_seats from public.restaurant_tables t',existingGuard('v_restaurant','p_reservation_id','array[p_to_table]'))
 ]),
 'public.seat_reservation_v1':route(staffOwner,'e6b51a404a6108c2fc78f06a806de1da',[
  insertBefore('if not exists(select 1 from public.restaurant_tables t where t.id=p_table and t.restaurant_id=v_restaurant and t.active',existingGuard('v_restaurant','p_reservation_id','array[p_table]'))
 ]),
 'public.rm_release05_install_v1':route(staffOwner,'d9e036f5c7add2537e2abc3ae2363034',[
  insertBefore('span := private.rm_ops_seat_span(target.starts_at,target.ends_at,stamp);',existingGuard('venue','target.id','selected'))
 ]),
 'private.rm015_slot':route('rm015_public_writer','695145da7420c7ecae901cad04f9c88d',null)
});
function replaceOnce(source,{before,after}){
 const at=source.indexOf(before);
 if(at<0||source.indexOf(before,at+before.length)>=0)throw new Error('RM384 route contract drift');
 return source.slice(0,at)+after+source.slice(at+before.length);
}
// Unit-testable compilation; only prepareRoomRouting is eligible for an exact
// candidate. The migration must separately check hashes/owners in its own
// transaction, preserve ACLs and not run before the full release is authorized.
export function transformRoomRouting(name,source){
 const config=routes[name];
 if(!config||typeof source!=='string'||!source.toLowerCase().startsWith(`create or replace function ${name}(`))throw new Error('RM384 route contract drift');
 if(name==='private.rm015_slot')return buildPortalRoomRaccord(source);
 return config.edits.reduce(replaceOnce,source);
}
export function prepareRoomRouting(name,source,owner){
 const config=routes[name];
 if(!config||owner!==config.owner)throw new Error('RM384 owner drift');
 if(createHash('md5').update(source).digest('hex')!==config.hash)throw new Error('RM384 hash drift');
 return transformRoomRouting(name,source);
}
