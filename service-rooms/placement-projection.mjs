// #384 — read-only projection of the exact authorized service revision.
// A missing/failed/late RPC is never a signal that room-state controls are off.
// The state table remains private; only the existing manager RPC is consumed.
const ROOM_STATES = new Set(['open','reserve','closed']);
const signature = c => c?.fresh === true && typeof c.scope === 'string' && c.scope &&
 typeof c.revision === 'string' && c.revision && typeof c.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.day) &&
 ['lunch','dinner'].includes(c.key) ? JSON.stringify([c.scope,c.day,c.key,c.revision]) : null;

function validateRooms(data, context) {
 if (data?.revision !== context.revision || !Array.isArray(data.rooms)) return null;
 const ids = new Set(), rooms = [];
 for (const r of data.rooms) {
  if (typeof r?.room_id !== 'string' || !r.room_id || ids.has(r.room_id) ||
      !ROOM_STATES.has(r.state) || typeof r.active !== 'boolean' || (!r.active && r.state !== 'closed')) return null;
  ids.add(r.room_id);
  rooms.push(Object.freeze({room_id:r.room_id,state:r.state,active:r.active}));
 }
 return Object.freeze(rooms);
}

export function createRoomProjectionController({readContext,rpc,onChange=()=>{},now=Date.now,maxAge=60_000}) {
 let entry=null, pending=null, epoch=0, stopped=false;
 function read() {
  const context = readContext(), key = signature(context);
  if (stopped || !key || entry?.key !== key || now()-entry.at > maxAge) return null;
  return entry.projection;
 }
 function invalidate() {
  const had = entry !== null;
  epoch++; entry=null; pending=null;
  if(had) onChange();
 }
 async function refresh() {
  if (stopped) return false;
  const context=readContext(), key=signature(context);
  if (!key) { invalidate(); return false; }
  if (read()) return true;
  if (pending?.key===key) return pending.promise;
  const seq=++epoch, had=entry!==null;
  entry=null;
  if(had) onChange();
  const promise=(async()=>{
   try {
    const response=await rpc('rm384_room_states_v1',{p_day:context.day,p_key:context.key});
    if(stopped||seq!==epoch||signature(readContext())!==key||response?.error) return false;
    const rooms=validateRooms(response?.data,context);
    if(!rooms) return false;
    const projection=Object.freeze({scope:context.scope,day:context.day,key:context.key,revision:context.revision,fresh:true,rooms});
    entry={key,at:now(),projection}; onChange(); return true;
   } catch { return false; }
  })();
  pending={key,seq,promise};
  promise.then(()=>{if(pending?.seq===seq)pending=null;});
  return promise;
 }
 return Object.freeze({read,refresh,invalidate,stop(){stopped=true;invalidate();}});
}
