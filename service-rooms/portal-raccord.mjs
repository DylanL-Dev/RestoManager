// Build a *candidate* SQL body from the existing portal writer. This helper
// neither connects to Supabase nor applies SQL. Verify the live function hash,
// owner and grants separately before any authorized deployment.
function once(source, previous, next) {
 const at=source.indexOf(previous);
 if(at<0||source.indexOf(previous,at+previous.length)>=0) throw new Error('RM384 portal contract drift');
 return source.slice(0,at)+next+source.slice(at+previous.length);
}
export function buildPortalRoomRaccord(source) {
 if(typeof source!=='string'||!/^create or replace function private\.rm015_slot\(/i.test(source)) throw new Error('RM384 portal contract drift');
 const capacity='select coalesce(sum(t.seats),0) into capacity from public.restaurant_tables t join public.restaurant_rooms m on m.id=t.room_id and m.restaurant_id=t.restaurant_id where t.restaurant_id=p_restaurant and t.active and m.active;';
 let sql=once(source,capacity,"select cap.open_seats into capacity from private.rm384_open_capacity_v1(p_restaurant,p_date,p_service) cap;if capacity is null then return jsonb_build_object('available',false,'reason','closed');end if;");
 sql=once(sql,'lim:=greatest(1,ceil(capacity*h.arrival_limit_percent/100.0)::integer);','lim:=ceil(capacity*h.arrival_limit_percent/100.0)::integer;');
 return once(sql,'private.ranked_booking_sets(p_ignore,null,p_party,start_at,finish)','private.rm384_ranked_new_booking_sets_v1(p_restaurant,p_ignore,null,p_party,start_at,finish)');
}
