import {snapshotRoomPlacement,guardRoomPlan,roomStateLabel,RM393_MENTIONS_RACCORD} from './service-rooms/placement-scope.mjs?v=rm384-placement2';
import {allowsExpressSimulation, liveSnapshot, parisTime, passageService} from './service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import {createLiveAdapter} from './placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1';
import {MINUTE, PRESENCE_MINUTES, canManageLiveFloor, floorReservations, liveFloorScope, readFloorSnapshot, safeFloorPlan, serviceFrame} from './rm-livefloor-data.mjs?v=2027.5-lf11-passage1-rm05c1-lf382-rm384r2-lf405-claim1';
import {LIVE_FLOOR_VERSION, mountLiveFloor} from './rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1';
import {fullscreenOwner} from './ui/fullscreen/native-fullscreen.mjs?v=lf454fs1';

import {privateMentionsWriteArgs} from './ui/live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';

function floorApi(scope) {
 const [restaurant,user] = JSON.parse(scope);
 const identity = {p_restaurant:restaurant,p_user:user};
 const result = async run => {
  const {supabase} = await import('./supabase-service-bridge.js?v=20261117-rm012-rm05c1-mentions2-lf405-claim1');
  if (!canManageLiveFloor(window) || liveFloorScope(window)!==scope) throw Object.assign(Error(),{code:'42501'});
  const {data,error} = await run(supabase);
  if (error) throw error;
  return data;
 };
 const readPlan = columns => result(supabase => supabase.from('live_floor_plans')
  .select(columns).eq('restaurant_id',restaurant).maybeSingle());
 let lastPlan;
 return {
  async read() {
   if (lastPlan !== undefined) {
    const latest = await readPlan('draft_version,published_version');
    if (latest === null) { lastPlan=null; return null; }
    if (lastPlan && latest.draft_version===lastPlan.draft_version && latest.published_version===lastPlan.published_version)
     return lastPlan;
   }
   const row = await readPlan('restaurant_id,draft_version,draft,published_version,published');
   if (row !== null && (row.restaurant_id !== restaurant || !Number.isSafeInteger(row.draft_version)))
    throw Error('Réponse de synchronisation invalide.');
   lastPlan=row;
   return row;
  },
  save:(base,payload) => result(supabase => supabase.rpc('save_live_floor_draft_v1',
   {...identity,p_expected_version:base,p_payload:payload})),
  publish:(base,published) => result(supabase => supabase.rpc('publish_live_floor_v1',
   {...identity,p_expected_version:base,p_expected_published:published})),
  readRanks:(day,service) => result(client => client.from('live_floor_service_ranks')
   .select('revision,sections').eq('restaurant_id',restaurant).eq('service_day',day).eq('service_key',service).maybeSingle()),
  rankTemplates:() => result(client => client.from('live_floor_rank_templates')
   .select('name,sections').eq('restaurant_id',restaurant).order('name').limit(100)),
  saveRanks:(day,service,revision,sections) => result(client => client.rpc('save_live_floor_ranks_v1',
   {...identity,p_day:day,p_service:service,p_revision:revision,p_sections:sections})),
  createRankTemplate:(name,sections) => result(client => client.rpc('create_live_floor_rank_template_v1',
   {...identity,p_name:name,p_sections:sections})),
  guestMentionsEnabled:() => result(client=>client.rpc('guest_mentions_read_v1',{p_ids:[]})).then(data=>Array.isArray(data)&&data.length===0),
  writeGuestMentions:args => result(client=>client.rpc('guest_mentions_write_v1',args)),
  history:() => result(supabase => supabase.from('live_floor_history').select('version,draft_version,published_at')
   .eq('restaurant_id',restaurant).order('version',{ascending:false}).limit(30))
 };
}

const mount = document.getElementById('liveFloorMount');
if (mount && allowsExpressSimulation(window)) {
 const scope = () => liveFloorScope(window);
 const restaurant = () => Boolean(scope() && canManageLiveFloor(window));
 const engine = ReservationEngine;
 const simShifts = () => ({dinner:{enabled:true, start:'19:00', end:'21:30'}});
 const simInput = (frame, rows, plan, links) => ({
  now:frame.origin + frame.now * MINUTE, reservations:rows, tablePlan:plan.tables, fusionLinks:links
 });
 let passageAdapter, mentionsScope;
 const readPassage = () => {
  const clock = Date.now();
  const state = liveSnapshot(window, () => TableStore.get(), clock);
  const rooms = window.RestoSharedRoomIds;
  return {...state, clock, passageService:state.loaded ? passageService(engine, clock) : null,
   tables:state.tables.map(table => ({...table, roomId:rooms?.get(table.roomId) ?? table.roomId}))};
 };
 const catalogReady = () => Boolean(restaurant() && window.RestoSupabaseReady &&
  window.RestoSyncState==='ok' && navigator.onLine &&
  typeof window.RestoCreateRestaurantTable==='function' && typeof window.RestoRefreshSharedService==='function');
 const bridge = {
  catalogReady, restaurant, fullscreen:fullscreenOwner(window),
  passage() {
   if (!restaurant() || !window.RestoPlacement) return null;
   passageAdapter ??= createLiveAdapter({read:readPassage, source:{}, placement:window.RestoPlacement});
   return {adapter:passageAdapter, read:readPassage, synchronize:() => window.RestoRefreshSharedService()};
  },
  canWelcome:() => Boolean(restaurant() && window.RestoSupabaseReady && window.RestoPlacement?.capabilities().walkIn),
  guestMentionsAvailable:() => Boolean(RM393_MENTIONS_RACCORD && restaurant() && scope()===mentionsScope),
  async writeGuestMentions(input) {
   const expected=scope();
   if (!bridge.guestMentionsAvailable() || !window.RestoSupabaseReady)
    throw Object.assign(Error('Informations client indisponibles pour cette fiche.'), {code:'42501'});
   const snapshot=readPassage();
   if(snapshot.scope!==expected)throw Object.assign(Error('Accès refusé.'),{code:'42501'});
   const args=privateMentionsWriteArgs(input,snapshot);
   const receipt=await floorApi(expected).writeGuestMentions(args);
   if (scope()!==expected || receipt?.id!==input.reservationId || receipt.revision!==args.p_revision+1)
    throw Error('Enregistrement à vérifier après synchronisation.');
   // The committed write is explicit. The regular subscription can complete a failed refresh.
   try { await window.RestoRefreshSharedService(); } catch { /* the existing sync retries */ }
   return receipt;
  },
  serviceActions:() => Boolean(restaurant() && window.RestoExpressFloor?.ready()),
  service(request, focus) {
   if (!bridge.serviceActions() || handoff || window.RestoScreens.current() !== 'live-floor') return false;
   const expected = scope();
   const ticket = {kept:false};
   return window.RestoExpressFloor.open({...request, scope:expected}, {
    enter() { handoff=ticket; ticket.kept=ui.showExpress(true); if (!ticket.kept) ui.close(); },
    leave() {
     if (handoff!==ticket) return;
     handoff=null;
     if (scope()!==expected || !restaurant()) return;
     if (ticket.kept) ui.showExpress(false);
     synchronize();
     if (window.RestoScreens.current()==='live-floor') ui.focusService(focus);
    }
   });
  },
  // The reader is always compatible. Authoring is off by default and QA-only when enabled.
  canEditTableDimensions:() => Boolean(restaurant() &&
   document.querySelector('meta[name="restomanager-live-floor-dimensions"]')?.content==='qa' &&
   window.RestoNotificationContext?.restaurantId==='6a750000-0000-4000-8000-000000000001'),
  canRenameCatalogRoom:() => catalogReady() && typeof window.RestoRenameRestaurantRoom==='function',
  canCreateCatalogRoom:() => catalogReady() && typeof window.RestoCreateRestaurantRoom==='function',
  async createCatalogRoom(name) {
   const expected=scope(), current=expected && readFloorSnapshot(window,TableStore.get());
   const label=typeof name==='string' ? name.trim() : '';
   if (!bridge.canCreateCatalogRoom() || !current?.fresh || !label || label.length>60 || current.rooms.length>=128)
    throw Error('Catalogue indisponible ou nom invalide.');
   if (current.rooms.some(r=>r.name.trim().toLocaleLowerCase('fr')===label.toLocaleLowerCase('fr')))
    throw Object.assign(Error('Ce nom existe déjà.'),{code:'23505'});
   const created=await window.RestoCreateRestaurantRoom(label);
   if (scope()!==expected || !created?.id) return false;
   try { await window.RestoRefreshSharedService(); }
   catch { return false; }
   return scope()===expected && readFloorSnapshot(window,TableStore.get())?.rooms.some(r=>r.id===created.id);
  },
  async renameCatalogRoom(id,name) {
   const expected=scope(), current=expected && readFloorSnapshot(window,TableStore.get());
   if (!bridge.canRenameCatalogRoom() || !current?.fresh || !current.rooms.some(r=>r.id===id) ||
       typeof name!=='string' || name.trim().length<1 || name.trim().length>60)
    throw Error('Salle ou nom indisponible.');
   const label=name.trim();
   await window.RestoRenameRestaurantRoom(id,label);
   if (scope()!==expected) return false;
   try { await window.RestoRefreshSharedService(); }
   catch { return false; }
   return scope()===expected && readFloorSnapshot(window,TableStore.get())?.rooms.some(r=>r.id===id && r.name===label);
  },
  canEditCatalogTable:() => catalogReady() && typeof window.RestoUpdateRestaurantTable==='function',
  async editCatalogTable({id,room,number,capacity,originalNumber,originalCapacity}) {
   const expected=scope(), current=expected && readFloorSnapshot(window,TableStore.get());
   const table=current?.tables.find(t=>t.id===id);
   if (!bridge.canEditCatalogTable() || !current?.fresh || !table || table.roomId!==room ||
       table.number!==originalNumber || table.capacity!==originalCapacity ||
       !Number.isSafeInteger(number) || number<1 || !Number.isSafeInteger(capacity) || capacity<1 || capacity>50)
    throw Error('Vérifiez le catalogue et les valeurs avant de réessayer.');
   if (current.tables.some(t=>t.id!==id && t.number===number))
    throw Object.assign(Error('Ce numéro de table existe déjà.'),{code:'23505'});
   if (number===table.number && capacity===table.capacity) return true;
   const updated=await window.RestoUpdateRestaurantTable({id,label:'Table '+number,seats:capacity,roomId:table.roomId});
   if (updated!==true) throw Error('Modification non confirmée.');
   if (scope()!==expected) return false;
   try { await window.RestoRefreshSharedService(); }
   catch { return false; }
   return scope()===expected && readFloorSnapshot(window,TableStore.get())?.tables.some(t=>
     t.id===id && t.roomId===room && t.number===number && t.capacity===capacity);
  },
  async createCatalogTable({number,capacity,room}) {
   const expected=scope(), current=expected && readFloorSnapshot(window,TableStore.get());
   if (!catalogReady() || !current?.fresh || !current.rooms.some(r=>r.id===room) ||
       !Number.isSafeInteger(number) || number<1 || !Number.isSafeInteger(capacity) || capacity<1)
    throw Error('Catalogue indisponible ou valeurs invalides.');
   if (current.tables.some(t=>t.number===number)) throw Object.assign(Error('Ce numéro de table existe déjà.'),{code:'23505'});
   await window.RestoCreateRestaurantTable({label:'Table '+number,seats:capacity,roomId:room});
   // The write is already confirmed; a failed refresh must not cause a retry.
   if (scope()!==expected) return false;
   try { await window.RestoRefreshSharedService(); }
   catch { return false; }
   return scope()===expected && readFloorSnapshot(window,TableStore.get())?.tables.some(t=>t.number===number && t.roomId===room);
  },
  roomStateLabel,
  scope, floorApi, minute:MINUTE, presence:PRESENCE_MINUTES, time:stamp => parisTime(stamp).time,
  read:() => readFloorSnapshot(window, TableStore.get()),
  frame(real, date, now) {
   return real ? serviceFrame(engine, Date.now()) : serviceFrame(engine, engine.parisInstant(date, '00:00') + now * MINUTE, simShifts);
  },
  reservations(snapshot, frame) {
   return snapshot ? floorReservations(snapshot.reservations, frame, engine, engine.getDefaultDuration()) : [];
  },
  placement(real, snapshot, frame, id, rows, plan, links, drawnTables) {
   if (real && !snapshot?.fresh) return {options:[], message:'Disponibilité à vérifier après synchronisation.'};
   if (!frame.key || !id) return {options:[]};
   const gateway = restaurant() ? window.RestoPlacement : null;
   if (real && !gateway) return {options:[],message:'Consultation Réception'};
   const simulator = window.RestoSmartPlacement;
   const input = real ? null : simInput(frame, rows, plan, links);
   const preview = tables => real ? gateway.preview(id, tables) :
    simulator.preview({...input, reservationId:id, targetTables:tables});
   const result = real ? gateway.suggest(id, {limit:snapshot.tables.length + 1}) : simulator.suggest({...input, reservationId:id, limit:2});
   let message = result?.message;
   const options = [];
   for (const choice of result?.choices ?? []) {
    if (real && !choice.targetTables.every(number => drawnTables.has(number))) continue;
    const checked = real ? preview(choice.targetTables) : choice;
    if (safeFloorPlan(checked, rows) && (!real || guardRoomPlan(snapshot,checked,rows.find(r=>String(r.id)===String(id))).ok)) options.push({...checked, label:choice.label});
    else message ??= (real&&checked?.ok ? guardRoomPlan(snapshot,checked,rows.find(r=>String(r.id)===String(id)))?.message:null)||checked?.message||'Ce changement touche une réservation déjà arrivée ou installée.';
    if (options.length===2) break;
   }
   const assigned = rows.find(row => String(row.id) === id)?.tables ?? [];
   if (!options.length && !message && assigned.length > 1) message = preview(assigned)?.message;
   return {options, message};
  },
  walk(real, snapshot, frame, guests, rows, plan, links) {
   if (!frame.key || real && !snapshot?.fresh || frame.now < frame.s || frame.now > frame.e) return [];
   if (real) {
    const gateway = restaurant() ? window.RestoPlacement : null;
    if (!gateway) return [];
    const groups = gateway.capabilities().version === 2 ? gateway.walkInGroups(guests) :
     gateway.walkInTables(guests).map(table => ({numbers:[table.number]}));
    return groups.filter(group => {
     const preview = gateway.preview(null, group.numbers, {mode:'walk-in', guests});
     return safeFloorPlan(preview, rows) && snapshotRoomPlacement(snapshot).permitsNew(group.numbers) && guardRoomPlan(snapshot,preview).ok;
    });
   }
   return window.RestoSmartPlacement.walkInGroups({...simInput(frame, rows, plan, links), guests});
  },
  simulatedMove(frame, rows, plan, links, id, numbers, minute) {
   const simulator = window.RestoSmartPlacement;
   const target = rows.find(row => row.id === id);
   if (!target) return {ok:false};
   if (minute != null) {
    const startsAt = new Date(frame.origin + minute * MINUTE).toISOString();
    const civil = parisTime(Date.parse(startsAt));
    rows = rows.map(row => row === target ? {...row, ...civil, startsAt} : row);
   }
   const input = simInput(frame, rows, plan, links);
   if (target.status === 'seated') {
    const groups = simulator.moveInstalledGroups(input, id);
    return {ok:groups.some(group => group.numbers.length === numbers.length && numbers.every(n => group.numbers.includes(n)))};
   }
   const preview = simulator.preview({...input, reservationId:id, targetTables:numbers, mode:'reassign'});
   return {ok:preview.ok && preview.changes.length === 0, message:preview.message};
  },
  async exit(express) {
   if (!await window.RestoScreens.request('tables')) return;
   if (!express || !restaurant()) return;
   // L'écran Tables complet masque le menu historique : seule l'autorisation du lanceur compte, pas son affichage.
   const button = document.querySelector('.sidebar .rmExpressLaunch');
   if (button && !button.hidden) button.click();
  },
  go:id => window.RestoScreens.request(id),
  unread() {
   const badge = document.querySelector('#serviceBell .serviceBellCount');
   return badge && !badge.hidden ? badge.textContent.trim() : '';
  },
  notifications() {
   const panel = document.getElementById('serviceReminderPanel');
   if (!panel || typeof window.RestoNotifications?.open !== 'function') return;
   // Live Floor rend la page inerte : la fenêtre des notifications reste utilisable, le temps de son affichage.
   const held = [];
   for (let node = panel; node && node !== document.body; node = node.parentElement) if (node.inert) { node.inert = false; held.push(node); }
   const restore = () => {
    if (window.RestoScreens.current() !== 'live-floor') return;
    for (const node of held) node.inert = true;
    ui?.focusMenu?.();
   };
   window.RestoNotifications.open();
   if (panel.open) panel.addEventListener('close', () => requestAnimationFrame(restore), {once:true}); else restore();
  },
  theme(value) {
   const picker = document.getElementById('themeMode');
   if (!picker) return;
   picker.value = value;
   picker.dispatchEvent(new Event('change', {bubbles:true}));
  }
 };
 let ui = null, handoff = null;
 function launcher(label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rmLiveFloorLaunch';
  button.hidden = true;
  button.setAttribute('aria-controls', 'liveFloorMount');
  button.innerHTML = '<i data-lucide="layout-grid" aria-hidden="true"></i><span>Live Floor</span>';
  button.setAttribute('aria-label', label);
  button.addEventListener('click', () => void open());
  return button;
 }
 const desktop = launcher('Live Floor');
 const mobile = launcher('Live Floor');
 const sidebar = document.querySelector('.sidebarSession');
 const account = document.getElementById('mobileAccountSync');
 sidebar?.before(desktop);
 account?.after(mobile);
 window.lucide?.createIcons?.({nodes:[desktop,mobile]});

 let identity = null, role = null;
 const access = () => Boolean(scope());
 async function open() {
  if (!access()) return false;
  const menu = document.getElementById('mobileAccountMenu');
  if (menu && !menu.hidden) document.getElementById('mobileAccountToggle')?.click();
  return window.RestoScreens.request('live-floor');
 }
 function synchronize() {
  const current = scope();
  const currentRole=window.RestoNotificationContext?.role;
  if (current !== identity || currentRole !== role) {
   handoff=null;
   passageAdapter?.close(); passageAdapter=undefined; mentionsScope=undefined;
   ui?.close({purge:true});
   identity = current;
   role=currentRole;
   if (RM393_MENTIONS_RACCORD && restaurant()) void floorApi(current).guestMentionsEnabled().then(enabled => {
    if (enabled === true && scope() === current && restaurant()) {
     mentionsScope=current;
     window.dispatchEvent(new Event('restomanager:livefloor-mentions-ready'));
    }
   }).catch(() => {});
  }
  desktop.hidden = mobile.hidden = !current;
  const active=Boolean(current&&window.RestoScreens.current()==='live-floor');
  for(const entry of [desktop,mobile]){
   if(active)entry.setAttribute('aria-current','page');else entry.removeAttribute('aria-current');
  }
  if (window.RestoScreens.current() !== 'live-floor') return ui?.close();
  if (!current) {
   if (window.RestoNotificationContext || mount.dataset.authResolved === 'true') window.RestoScreens.rejectLiveFloor();
   return;
  }
  if (!handoff && mount.dataset.shellReady === 'true') {
   if (!ui) {
    ui = mountLiveFloor(bridge);
    // Le compteur suit la cloche de l'application : lire une notification le met à jour aussitôt.
    const bell = document.getElementById('serviceBell');
    if (bell) new MutationObserver(() => ui.bell()).observe(bell, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['hidden']});
   }
   ui.open();
  }
 }
 for (const event of ['restomanager:screen','restomanager:notification-context','restomanager:livefloor-shell-ready']) window.addEventListener(event, synchronize);
 window.addEventListener('pagehide', () => ui?.close({purge:true}));
 window.addEventListener('pageshow', event => { if (event.persisted) synchronize(); });
 window.RestoLiveFloor = Object.freeze({
  version:LIVE_FLOOR_VERSION, open, close:() => bridge.exit(false), access,
  updateState:() => access() ? ui?.updateState() : undefined,
  layout:() => access() && window.RestoScreens.current() === 'live-floor' ? ui?.layout() ?? null : null,
  simulate:on => restaurant() && window.RestoScreens.current() === 'live-floor' && (ui?.setSource(!on) ?? false)
 });
 synchronize();
} else if (mount) {
 window.RestoScreens.rejectLiveFloor();
}
