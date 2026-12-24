// #384 manager host bridge. The caller must pass the verified feature flag;
// no inference from hostname alone and no private employee RPC from this path.
import { mountRoomManager } from './room-manager.mjs';
import { createRoomProjectionController } from '../../service-rooms/placement-projection.mjs?v=rm384-placement2';
import { serviceFrame } from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2';


export function managerRoomHostInputs(source, identity, stamp = Date.now(), tableStore = source.TableStore) {
 const context = source.RestoNotificationContext;
 const authorized = !!identity?.restaurantId && !!identity?.userId &&
  context?.role === 'fb_admin' && context.restaurantId === identity.restaurantId &&
  context.userId === identity.userId && source.RestoReception !== true;
 const ready = authorized && source.RestoSharedDataLoaded === true &&
  source.RestoExpressSnapshotRestaurantId === identity.restaurantId &&
  source.RestoLiveFloorSnapshotScope === JSON.stringify([identity.restaurantId,identity.userId]);
 const online = ready && source.navigator?.onLine !== false && source.RestoSupabaseReady === true;
 const roomNames = new Map();
 if (ready) for (const room of tableStore?.get()?.rooms ?? []) {
  const uuid = source.RestoSharedRoomIds?.get(room.id);
  if (uuid && typeof room.name === 'string') roomNames.set(uuid, room.name);
 }
 const engine = source.ReservationEngine;
 const frame = ready && typeof engine?.getShiftsForDate === 'function' && typeof engine?.parisInstant === 'function'
  ? serviceFrame(engine, stamp) : null;
 const initial = frame?.key ? { day: frame.day, key: frame.key } : null;
 return { authorized, ready, online, roomNames, initial };
}

// Register a native category like the existing Gestion modules; the service
// category organizer takes over the details element. No writes on mount, and
// no render/room names after sign-out, venue change or a role change.
export function connectRoomManagerHost({ source = window, tableStore = source.TableStore, root, rpc, identity, enabled, now = Date.now }) {
 if (enabled !== true || !root || typeof rpc !== 'function') return null;
 let mounted = null, details = null, stylesheet = null, snapshotRevision = null, wasOnline = false, listening = true;
 const get = () => managerRoomHostInputs(source, identity, now(), tableStore);
 const events = ['restomanager:supabase-snapshot','restomanager:connection-state','restomanager:notification-context','offline','online'];
 const clear = () => { mounted?.destroy(); mounted = null; details?.remove(); details = null; stylesheet?.remove(); stylesheet = null; snapshotRevision = null; wasOnline = false; };
 function update() {
  if (!listening) return;
  const state = get();
  if (!state.authorized) { clear(); return; }
  if (!state.ready) { wasOnline=false; mounted?.invalidate(); return; }
  if (!mounted) {
   if (!state.online) return;
   const d = root.ownerDocument;
   stylesheet = d.createElement('link'); stylesheet.rel = 'stylesheet'; stylesheet.href = new URL('./room-manager.css', import.meta.url); d.head.append(stylesheet);
   details = d.createElement('details'); details.id = 'manageServiceRooms'; details.className = 'managementGroup';
   const summary = d.createElement('summary'); summary.className = 'managementGroupHead';
   const icon = d.createElement('span'); icon.className = 'managementGroupIcon'; icon.setAttribute('aria-hidden','true'); const glyph=d.createElement('i'); glyph.dataset.lucide='door-open'; icon.append(glyph);
   const words=d.createElement('span'); words.className='managementGroupWords'; const title=d.createElement('strong'); title.textContent='Salles du service'; const caption=d.createElement('small'); caption.textContent='Ouverture, réserve et capacité physique'; words.append(title,caption);
   const chevron=d.createElement('span'); chevron.className='managementChevron'; const arrow=d.createElement('i'); arrow.dataset.lucide='chevron-down'; chevron.append(arrow); summary.append(icon,words,chevron);
   const body=d.createElement('div'); body.className='managementGroupBody'; const mount=d.createElement('div'); body.append(mount); details.append(summary,body); root.append(details);
   snapshotRevision=source.RestoServiceRevision; wasOnline=true;
   mounted=mountRoomManager(mount,{rpc,authorized:()=>get().authorized,online:()=>get().online,roomName:id=>get().roomNames.get(id),initial:state.initial});
   source.lucide?.createIcons?.();
   return;
  }
  if(!state.online){wasOnline=false;mounted.invalidate();return;}
  const next=source.RestoServiceRevision;
  if(next!==snapshotRevision||!wasOnline){snapshotRevision=next;wasOnline=true;void mounted.refresh();}
 }
 for(const event of events) source.addEventListener(event,update);
 update();
 return Object.freeze({refresh:update,destroy(){listening=false;for(const event of events)source.removeEventListener(event,update);clear();}});
}

// Independent from the form's selected day. Only the exact active authenticated
// service projection is supplied to actual placement consumers.
export function connectManagerRoomProjection({source=window,tableStore=source.TableStore,rpc,identity,enabled,now=Date.now}) {
 if(enabled!==true||typeof rpc!=='function')return null;
 const readContext=()=>{
  const state=managerRoomHostInputs(source,identity,now(),tableStore);
  return {fresh:state.online,scope:JSON.stringify([identity.restaurantId,identity.userId]),
   revision:source.RestoServiceRevision,day:state.initial?.day,key:state.initial?.key};
 };
 const controller=createRoomProjectionController({readContext,rpc,now,onChange:()=>source.dispatchEvent(new Event('restomanager:room-state-projection'))});
 const update=()=>{void controller.refresh();};
 const events=['restomanager:supabase-snapshot','restomanager:connection-state','restomanager:notification-context','offline','online'];
 for(const event of events)source.addEventListener(event,update);
 source.RestoRoomPlacementProjection=controller.read;
 const timer=source.setInterval(update,20_000);
 update();
 return Object.freeze({stop(){source.clearInterval(timer);for(const event of events)source.removeEventListener(event,update);controller.stop();if(source.RestoRoomPlacementProjection===controller.read)delete source.RestoRoomPlacementProjection;}});
}
