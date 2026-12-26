// #384 manager host bridge. The caller must pass the verified feature flag;
// no inference from hostname alone and no private employee RPC from this path.
import { mountRoomManager } from './room-manager.mjs?v=rm-design-01-raccord2';
import { createRoomProjectionController } from '../../service-rooms/placement-projection.mjs?v=rm384-placement2';
import { serviceFrame } from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';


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
   stylesheet = d.createElement('link'); stylesheet.rel = 'stylesheet'; stylesheet.href = new URL('./room-manager.css?v=rm-design-01-raccord2', import.meta.url); d.head.append(stylesheet);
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

// RM-DESIGN-01-ROOMS-UX — Gestion → Salles host (prepared, not wired: the
// shell call in v3-connected-auth.js is reserved; see docs/audits patch).
// Mounts the room cards inside the existing « Gestion des salles » section
// (#roomManagerList) using the same #395 controller and the same catalog RPCs
// as service-v3-table-admin.js. The legacy list is hidden only while mounted.
// Same fb_admin gate as connectRoomManagerHost: no PIN/Reception access.
export async function connectRoomsBoardHost({ source = window, tableStore = source.TableStore, root, rpc, identity, enabled, now = Date.now }) {
 if (enabled !== true || !root || typeof rpc !== 'function') return null;
 const { mountRoomsBoard } = await import('./rooms-board.mjs?v=rm-design-01-raccord2');
 const roomRpc = watchRoomWrites(source, rpc);
 let mounted = null, holder = null, stylesheet = null, legacy = null, snapshotRevision = null, wasOnline = false, listening = true;
 const get = () => managerRoomHostInputs(source, identity, now(), tableStore);
 const events = ['restomanager:supabase-snapshot','restomanager:room-state-changed','restomanager:connection-state','restomanager:notification-context','restomanager:v3-tables','offline','online'];
 const clear = () => { mounted?.destroy(); mounted = null; holder?.remove(); holder = null; stylesheet?.remove(); stylesheet = null; if (legacy) legacy.hidden = false; legacy = null; snapshotRevision = null; wasOnline = false; };
 const failure = (error, fallback) => Object.assign(new Error('ROOM_CATALOG'), { userMessage: source.RestoErrors?.message?.(error, fallback) || fallback });
 // A catalog refresh (rename/remove) never changes room states: no state re-read while it runs,
 // so the board keeps its confirmation message.
 let catalogBusy = false;
 const catalog = (name, fallback) => async (...args) => {
  const state = get(), fn = source[name];
  if (!state.online || typeof fn !== 'function') throw failure(null, 'Synchronisation indisponible : aucune modification appliquée.');
  const uuid = source.RestoSharedRoomIds?.get(args[0]);
  if (!uuid) throw failure(null, 'Salle introuvable pour cet établissement.');
  catalogBusy = true;
  try { await fn(uuid, ...args.slice(1)); await source.RestoRefreshSharedService?.(); }
  catch (error) { source.RestoErrors?.diagnostic?.('room-action', error); throw failure(error, fallback); }
  finally { catalogBusy = false; }
 };
 const actions = { rename: catalog('RestoRenameRestaurantRoom', 'Cette modification de salle n’est pas confirmée.'), remove: catalog('RestoDeactivateRestaurantRoom', 'La suppression de la salle n’est pas confirmée.') };
 function update(event) {
  if (!listening) return;
  const state = get();
  if (!state.authorized) { clear(); return; }
  if (!state.ready) { wasOnline = false; mounted?.invalidate(); return; }
  if (!mounted) {
   const section = root.querySelector('#roomManagerList')?.closest('.roomManager');
   if (!state.online || !section) return;
   const d = root.ownerDocument;
   stylesheet = d.createElement('link'); stylesheet.rel = 'stylesheet'; stylesheet.href = new URL('./rooms-board.css?v=rm-design-01-raccord2', import.meta.url); d.head.append(stylesheet);
   legacy = section.querySelector('#roomManagerList'); legacy.hidden = true;
   holder = d.createElement('div'); holder.id = 'manageRoomsBoard'; legacy.after(holder);
   snapshotRevision = source.RestoServiceRevision; wasOnline = true;
   mounted = mountRoomsBoard(holder, {
    rpc: roomRpc, authorized: () => get().authorized, online: () => get().online, initial: state.initial,
    plan: () => (get().ready ? tableStore?.get?.() : null), roomIds: () => (get().ready && source.RestoSharedRoomIds instanceof Map ? source.RestoSharedRoomIds : new Map()),
    rights: () => { const s = get(); return { changeState: s.online, online: s.online, rename: s.online && typeof source.RestoRenameRestaurantRoom === 'function', remove: s.online && typeof source.RestoDeactivateRestaurantRoom === 'function' }; },
    embedded: true, actions, confirm: (message, options) => source.RestoDialog?.confirm?.(message, options) ?? false,
    iconize: () => source.lucide?.createIcons?.(),
   });
   return;
  }
  if (!state.online) { wasOnline = false; mounted.invalidate(); return; }
  const next = source.RestoServiceRevision;
  // RM-DESIGN-01-ROOMS-RACCORD: a room state can change on another post (or from the quick
  // access) without a new service revision: every synchronisation re-reads the server.
  const reread = !catalogBusy && (event?.type === 'restomanager:supabase-snapshot' || event?.type === 'restomanager:room-state-changed');
  if (next !== snapshotRevision || !wasOnline || reread) { snapshotRevision = next; wasOnline = true; void mounted.refresh(); }
  else mounted.repaint();
 }
 for (const event of events) source.addEventListener(event, update);
 update();
 return Object.freeze({ refresh: update, destroy() { listening = false; for (const event of events) source.removeEventListener(event, update); clear(); } });
}

// RM-DESIGN-01-ROOMS-RACCORD — a confirmed room state write is announced so the
// arrival threshold (RestoRush) drops its cache on this post too. Nothing else changes:
// the #395 controller keeps its exact revision and server read-back.
export function watchRoomWrites(source, rpc) {
 return async (name, args) => {
  const response = await rpc(name, args);
  if (name === 'rm384_set_room_state_v1' && response && !response.error) source.dispatchEvent(new Event('restomanager:room-state-changed'));
  return response;
 };
}
