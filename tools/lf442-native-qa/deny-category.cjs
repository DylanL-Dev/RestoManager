'use strict';
// Closed categorical telemetry, no bodies, query, IDs, header values, raw paths or tokens.
const names=new Set(['rm012_services_v1','rm012_close_v1','rm015_staff_v1','booking_draft_v3','booking_draft_status_v1','service_sync_state_v1','rm384_room_states_v1','rm384_reception_slot_capacity_v1','reception_reservations_v1','reception_notifications_v1','guest_mentions_read_v1','express_claims_v2','cancel_reservation_v3']);
const kinds=new Set(['GET','POST','OPTIONS','PUT','PATCH','DELETE']);
function category(method,pathname){const safeMethod=kinds.has(method)?method:'OTHER';if(typeof pathname!=='string')return safeMethod+':other';const m=/^\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(pathname);return safeMethod+':'+(m?(names.has(m[1])?m[1]:'rpc-other'):pathname==='/functions/v1/rm-employee'?'rm-employee':pathname.startsWith('/rest/v1/')?'rest-other':pathname.startsWith('/auth/v1/')?'auth-other':'other')}
module.exports={category};
