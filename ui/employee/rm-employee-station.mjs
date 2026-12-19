import {bindEmployeeUI,esc,mountPinPad,readServerRights,renderAccompanyPanel,renderArrivalsPanel,
  renderProfilePicker,renderServiceShell,watchLayout} from './rm-employee-ui.mjs?v=rm364';
import {employeeRequest} from './rm-employee-api.mjs';
import {decodeBookingDetails} from '../../reservation-details.js?v=20261108-tables-display';
import {MINUTE,isWaiting,parisTime,roomViews} from '../../service-v3-express-data.mjs?v=2027.4-ops051-passage1-rm05c1';

const root = document.getElementById('employeeRoot');
const request = employeeRequest(location);
const postKey = 'restomanager.employee.post';
const tokenKey = 'restomanager.employee.session';
const switchKey = 'restomanager.employee.switch';
const modes = new Map([['floor','Live Floor'],['rush','Coup de feu'],['passage','Passage']]);
const isHistoricOrigin = location.hostname.endsWith('.github.io') ||
  location.hostname === 'restomanager-v3-supabase-integration.onrender.com';

let post, session, generation = 0, pending = false, refreshing = false, snapshot, profiles = [], pad, layout;
let mode = modes.has(location.hash.slice(1)) ? location.hash.slice(1) : 'floor';
let selected = null, release = null, message = '', reassignment = null;
let floor, rush;
let floorOpen = false;
let lastMarkup;

function paint(markup) {
  if (markup === lastMarkup) return;
  const previous = document.activeElement?.closest('[data-rmemp-action]');
  const identity = previous && {...previous.dataset};
  const scroll = [...root.querySelectorAll('.rmemp-panel-b,.employee-tables')].map(node=>node.scrollTop);
  root.innerHTML = lastMarkup = markup;
  root.querySelectorAll('.rmemp-panel-b,.employee-tables').forEach((node,index)=>{node.scrollTop = scroll[index] ?? 0;});
  if (identity) {
    [...root.querySelectorAll('[data-rmemp-action]')].find(node=>Object.keys(identity).every(key=>node.dataset[key] === identity[key]))
      ?.focus({preventScroll:true});
  }
}

function olderResponse(previous) { return previous !== generation; }

function showEntry(content) {
  paint(`<section class="employee-entry"><h1>Poste employé</h1>
    <p class="employee-status" role="status">${esc(message)}</p>${content}</section>`);
}

function showPairing() {
  showEntry(`<form id="employeePair" autocomplete="off">
    <label>Code d’enrôlement <input name="credential" type="password" minlength="64" maxlength="64" required
      spellcheck="false" autocapitalize="off" autocomplete="off"></label>
    <button class="rmemp-btn p" type="submit">Associer le poste</button></form>`);
}

function showProfiles() {
  if (pad) return;
  showEntry(renderProfilePicker({profiles}) +
    '<button type="button" class="rmemp-btn" data-rmemp-action="reload-profiles">Actualiser les profils</button> ' +
    '<button type="button" class="rmemp-btn" data-rmemp-action="forget-post">Dissocier ce navigateur</button>');
}

function hideFloor() {
  if (floorOpen) floor?.close({purge:true});
  floorOpen = false;
}

function clearSnapshot() {
  hideFloor();
  snapshot = null;
  rush?.close();
  selected = release = reassignment = null;
  lastMarkup = null;
  root.replaceChildren();
}

function clearSession() {
  generation++;
  session = null;
  sessionStorage.removeItem(tokenKey);
  pad?.destroy();
  pad = null;
  profiles = [];
  clearSnapshot();
}

async function chooseProfileList() {
  if (!post) { showPairing(); return; }
  const expected = generation;
  const value = await request('profiles',{post});
  if (olderResponse(expected) || session) return;
  profiles = Array.isArray(value.profiles) ? value.profiles.filter(p=>p.role === 'server').map(p=>({...p,roleLabel:'Serveur'})) : [];
  if (!profiles.length) message = 'Aucun profil disponible. Vérifiez le poste et le service auprès du responsable.';
  showProfiles();
}

function startPin(id) {
  const profile = profiles.find(row=>row.id === id);
  if (!profile || !post || session) return;
  const expected = ++generation;
  const station = post;
  showEntry('<div id="employeePin"></div>');
  pad = mountPinPad(root.querySelector('#employeePin'),{
    profile,
    verify:async (pin,isCurrent)=>{
      const result = await request('open',{post:station,employee:profile.id,pin});
      const token = result.session?.token;
      if (token && (olderResponse(expected) || !isCurrent() || document.visibilityState === 'hidden')) {
        void request('close',{post:station,session:token});
        return {ok:false};
      }
      return result;
    },
    onSuccess:result=>{
      pad = null;
      clearSnapshot();
      session = result.session.token;
      sessionStorage.setItem(tokenKey,session);
      localStorage.setItem(switchKey,crypto.randomUUID());
      message = '';
      void refresh();
    },
    onCancel:()=>{
      generation++;
      pad = null;
      showProfiles();
    }
  });
}

function model(value) {
  const tables = value.tables.map((row,index)=>({
    id:row.id,number:Number(row.label.match(/\d+$/)?.[0]) || index+1,label:row.label,roomId:row.room_id,
    roomName:row.room_name,capacity:row.seats
  }));
  // Express and the floor use a numeric display key. Preserve labels and use a
  // unique fallback when the catalog contains a label with no unique number.
  const numbers = new Set();
  for (const table of tables) {
    if (numbers.has(table.number)) table.number = 1000 + tables.indexOf(table);
    numbers.add(table.number);
  }
  const roomMap = new Map(tables.map(table=>[table.roomId,{id:table.roomId,name:table.roomName}]));
  const byId = new Map(tables.map(table=>[table.id,table]));
  const reservations = value.reservations.map(row=>{
    const time = parisTime(new Date(row.starts_at));
    const details = decodeBookingDetails(row.service_notes ?? '',row.hotel_room);
    return {...row,...time,id:row.id,client:row.guest_name,guests:row.party_size,hotelRoom:row.hotel_room,
      type:details.type,notes:details.notes,allergies:details.allergies,walkIn:Boolean(row.walkin_type),
      seatedAt:row.seated_at,duration:(Date.parse(row.ends_at)-Date.parse(row.starts_at))/MINUTE,
      tables:row.table_ids.map(id=>byId.get(id)?.number).filter(Number.isInteger)};
  });
  return {tables,byId,rooms:[...roomMap.values()],reservations,links:(value.links ?? []).map(pair=>pair.map(id=>byId.get(id)?.number)).filter(pair=>pair.every(Number.isInteger)),now:parisTime(new Date(value.at))};
}

function arrivalsFor(current,rights) {
  return current.reservations.filter(isWaiting).map(row=>({
    id:row.id,name:row.client,pax:row.guests,time:row.time,origin:row.type,room:row.hotelRoom,
    rankIds:[rights.rankId],state:row.status === 'arrived' ? 'arrived' : 'expected',
    allergy:row.allergies,note:row.notes,walkIn:row.walkIn,assignedOnly:true,
    claimedBy:row.claimed && !row.own_claim ? 'Un autre poste' : null,
    proposals:row.own_claim ? [{tableId:row.table_ids[0],label:row.table_ids.map(id=>current.byId.get(id)?.label).join(' + '),
      detail:'Affectation actuelle'}] : []
  }));
}

function draw() {
  if (!snapshot) return;
  const rights = readServerRights(snapshot.rights);
  const scope = rights.defaultScope;
  if (!scope) {
    showEntry(`<p>Aucun rang attribué pour ce service.</p>
    <button class="rmemp-btn" type="button" data-rmemp-action="switch-user">Changer d’utilisateur</button>`);
    return;
  }
  const current = model(snapshot);
  const arrivals = arrivalsFor(current,rights);
  const arrival = arrivals.find(row=>row.id === selected && row.proposals.length);
  const menu = `<nav class="employee-modes" aria-label="Modes du service">${[...modes].map(([key,title])=>
    `<button class="rmemp-btn" type="button" data-rmemp-action="mode" data-mode="${key}" ${mode === key ? 'aria-current="page"' : ''}>${title}</button>`).join('')}</nav>`;
  const arrivalHtml = arrival ? renderAccompanyPanel({arrival,rights,scope,
    extraAction: mode === 'floor' && !arrival.walkIn ? tableChangePanel(arrival) : ''}) : renderArrivalsPanel({arrivals,rights,scope});
  const visiblePassages = current.reservations.filter(row=>row.walkIn && row.status === 'seated');
  const rooms = mode === 'passage'
    ? `<h2>Passages installés</h2><ul class="employee-table-list">${visiblePassages.map(row=>`<li>${esc(row.client)} · ${row.guests} pers.</li>`).join('')}</ul>
        ${visiblePassages.length ? '' : '<p>Aucun passage installé dans ce rang.</p>'}`
    : roomViews(current).map(room=>`<section><h3>${esc(room.name)}</h3><ul class="employee-table-list">${room.tables.map(({table,state})=>{
        const occupied = current.reservations.find(row=>row.status === 'seated' && row.tables.includes(table.number));
        const button = occupied ? release === occupied.id
          ? `<button class="rmemp-btn p" type="button" data-rmemp-action="release" data-id="${occupied.id}">Confirmer le départ</button>
             <button class="rmemp-btn" type="button" data-rmemp-action="cancel-release">Annuler</button>`
          : `<button class="rmemp-btn" type="button" data-rmemp-action="offer-release" data-id="${occupied.id}">Libérer</button>` : '';
        return `<li><strong>${esc(table.label)}</strong><small>${esc(state.label)}</small>${button}</li>`;
      }).join('')}</ul></section>`).join('');
  const notifications = snapshot.notifications.length;
  const content = `<div class="employee-tables">
    <p role="status" class="employee-status">${esc(message)}</p>
    <p><strong>${snapshot.counts.waiting}</strong> à installer · <strong>${notifications}</strong> notification${notifications === 1 ? '' : 's'}</p>
    ${snapshot.notifications.length ? `<ul class="employee-notifications" aria-label="Notifications">${snapshot.notifications.map(item=>{
      const row=current.reservations.find(record=>record.id === item.reservationId);
      return row ? `<li class="rmemp-chip w">${esc(row.client)} · ${item.kind === 'new' ? 'nouvelle réservation' : 'réservation modifiée'}</li>` : '';
    }).join('')}</ul>` : ''}
    ${mode === 'floor' ? '<button class="rmemp-btn" type="button" data-rmemp-action="open-floor">Ouvrir le plan Live Floor</button>' : ''}
    ${mode === 'rush' ? '<button class="rmemp-btn" type="button" data-rmemp-action="open-rush">Ouvrir Coup de feu</button>' : ''}
    ${rooms}</div>`;
  paint(renderServiceShell({layout,rights,scope,serviceLabel:modes.get(mode),
    serviceTime:snapshot.service.key === 'dinner' ? 'Dîner' : 'Déjeuner',panelHtml:arrivalHtml,planHtml:content,
    navigationHtml:menu,allowExit:false}));
}

async function refresh() {
  if (pending || refreshing || !session || navigator.onLine === false) return;
  const expected = generation;
  refreshing = true;
  try {
    const value = await request('snapshot',{post,session});
    if (olderResponse(expected)) return;
    if (!value.ok) {
      clearSnapshot();
      if (value.code === 'unavailable') {
        message = 'Synchronisation interrompue.';
        showEntry('<button class="rmemp-btn" type="button" data-rmemp-action="switch-user">Changer d’utilisateur</button>');
      } else {
        clearSession();
        message = 'Session terminée. Choisissez un profil.';
        await chooseProfileList();
      }
      return;
    }
    const before = snapshot?.rights?.rank?.id;
    snapshot = value;
    if (before && before !== snapshot.rights.rank?.id) {
      hideFloor();
      rush?.close();
      selected = release = null;
    }
    draw();
    if (floorOpen || rush) window.dispatchEvent(new Event('restomanager:employee-snapshot'));
  } finally {
    refreshing = false;
    if (olderResponse(expected) && session) void refresh();
  }
}

function tableChangePanel(arrival) {
  const row = snapshot?.reservations.find(item=>item.id === arrival.id);
  if (!row?.own_claim || row.table_ids.length !== 1) return '';
  const menu = reassignment?.id === row.id && reassignment.version === row.version ? reassignment : null;
  if (!menu) return '<button type="button" class="rmemp-btn ghost" data-rmemp-action="offer-reassignment">Changer de table</button>';
  return `<section aria-label="Changer de table"><p>Tables disponibles dans ton rang</p>
    ${menu.choices.length ? menu.choices.map(table=>`<button type="button" class="rmemp-btn" data-rmemp-action="confirm-reassignment"
    data-table-id="${esc(table.id)}">Choisir ${esc(table.label)} · ${esc(table.room)}</button>`).join('') :
    '<p role="status">Aucune autre table compatible. La table actuelle est conservée.</p>'}
    <button type="button" class="rmemp-btn ghost" data-rmemp-action="cancel-reassignment">Garder la table actuelle</button></section>`;
}

async function changeTable(destination = null) {
  const row = snapshot?.reservations.find(item=>item.id === selected);
  if (!row?.own_claim || mode !== 'floor' || pending || navigator.onLine === false) return;
  if (destination && !(reassignment?.id === row.id && reassignment.version === row.version &&
      reassignment.choices.some(item=>item.id === destination))) return;
  const expected = ++generation;
  pending = true;
  message = '';
  try {
    const value = await request('reassignment',{post,session,reservation:row.id,version:row.version,destination});
    if (olderResponse(expected) || mode !== 'floor' || selected !== row.id) return;
    if (!value.ok) {
      reassignment = null;
      message = value.code === 'conflict' ? 'Changement refusé. La table prévue est conservée.' : 'Changement de table indisponible.';
    } else if (destination) {
      reassignment = null;
      message = 'Table modifiée. Le client n’est pas encore installé.';
    } else {
      reassignment = {id:row.id,version:row.version,choices:Array.isArray(value.choices) ? value.choices : []};
    }
  } finally {
    pending = false;
    if (!olderResponse(expected)) draw();
    void refresh();
  }
}

async function action(operation,id) {
  const row = snapshot?.reservations.find(item=>item.id === id);
  if (!row || pending || navigator.onLine === false) return;
  reassignment = null;
  const expected = ++generation;
  pending = true;
  message = '';
  try {
    const result = await request('action',{post,session,action:operation,reservation:id,version:row.version});
    if (olderResponse(expected)) return;
    if (!result.ok) message = result.code === 'conflict' ? 'Le dossier a changé ou la table est indisponible.' : 'Action indisponible.';
    if (operation === 'accompany' && result.ok) selected = id;
    if (['install','cancel-claim'].includes(operation) && result.ok) selected = null;
    release = null;
  } finally {
    pending = false;
    await refresh();
  }
}

async function switchUser() {
  const old = session;
  const station = post;
  clearSession();
  localStorage.setItem(switchKey,crypto.randomUUID());
  message = '';
  showProfiles();
  if (old) void request('close',{post:station,session:old});
  await chooseProfileList();
}

function openReservation(id) {
  const row = snapshot?.reservations.find(item=>item.id === id);
  if (!row) return false;
  hideFloor();
  if (row.status === 'seated') {release = row.id;draw();}
  else if (row.own_claim) {selected = row.id;draw();}
  else void action('accompany',row.id);
  return true;
}

async function openFloor() {
  const expected = generation;
  const {createEmployeeFloor} = await import('./rm-employee-floor.mjs');
  if (olderResponse(expected) || !snapshot?.rights?.rank || mode !== 'floor') return;
  floor ??= createEmployeeFloor({
    read:()=>snapshot ? {...snapshot, ...model(snapshot)} : null,
    exit:()=>{hideFloor();draw();},
    openReservation
  });
  floor.open();
  floorOpen = true;
}

const emptyRush = ()=>({
  scope:null,loaded:false,fresh:false,rooms:[],tables:[],reservations:[],now:parisTime(new Date())
});

async function openRush() {
  const expected = generation;
  const {mountExpress} = await import('../../service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1');
  if (olderResponse(expected) || !snapshot?.rights?.rank || mode !== 'rush') return;
  rush ??= mountExpress(document.body,null,{employee:{
    empty:emptyRush,
    read:()=>{
      if (!snapshot?.rights?.rank) return emptyRush();
      return {...model(snapshot),
        scope:JSON.stringify([snapshot.rights.employeeId,snapshot.rights.rank.id]),
        counts:snapshot.counts,notifications:snapshot.notifications,loaded:true,fresh:true,
        updatedAt:Date.parse(snapshot.at),employeeScope:{start:Date.parse(snapshot.service.from),end:Date.parse(snapshot.service.to)}};
    },
    visibility:open=>{root.hidden = open;},
    openReservation
  }});
  rush.open();
}

if (isHistoricOrigin) {
  message = 'Ouvrez le poste sur l’adresse protégée dédiée.';
  showEntry('');
} else {
  post = localStorage.getItem(postKey);
  session = sessionStorage.getItem(tokenKey);
  watchLayout(window,value=>{layout = value;draw();});
  showEntry('');
  if (post && session) void refresh();
  else void chooseProfileList();

  root.addEventListener('submit',async event=>{
    if (event.target.id !== 'employeePair') return;
    event.preventDefault();
    if (pending) return;
    const field = event.target.elements.credential;
    const candidate = field.value.trim().toLowerCase();
    field.value = '';
    if (!/^[a-f0-9]{64}$/.test(candidate)) return;
    pending = true;
    const result = await request('pair',{code:candidate});
    pending = false;
    if (!result.ok || !result.credential) {
      message = 'Association indisponible. Demandez un code valide au responsable.';
      showPairing();
      return;
    }
    post = result.credential;
    localStorage.setItem(postKey,post);
    message = '';
    await chooseProfileList();
  });
  bindEmployeeUI(root,{
    'pick-profile':el=>startPin(el.dataset.profileId),
    'reload-profiles':()=>{message = '';void chooseProfileList();},
    'forget-post':()=>{
      const station = post;
      const old = session;
      clearSession();
      if (old) void request('close',{post:station,session:old});
      localStorage.removeItem(postKey);
      post = null;
      message = '';
      showPairing();
    },
    'switch-user':()=>void switchUser(),
    'open-floor':()=>void openFloor().catch(()=>{message='Plan indisponible.';draw();}),
    'open-rush':()=>void openRush().catch(()=>{message='Coup de feu indisponible.';draw();}),
    mode:el=>{
      const next = el.dataset.mode;
      if (!modes.has(next)) return;
      mode = next;
      reassignment = null;
      selected = release = null;
      history.replaceState(null,'','#'+mode);
      draw();
      if (mode === 'rush') void openRush().catch(()=>{message='Coup de feu indisponible.';draw();});
    },
    accompany:el=>void action('accompany',el.dataset.arrivalId),
    install:()=>void action('install',selected),
    'offer-reassignment':()=>void changeTable(),
    'confirm-reassignment':el=>void changeTable(el.dataset.tableId),
    'cancel-reassignment':()=>{reassignment = null;draw();},
    'accompany-cancel':()=>void action('cancel-claim',selected),
    'offer-release':el=>{release = el.dataset.id;draw();},
    'cancel-release':()=>{release = null;draw();},
    release:el=>void action('release',el.dataset.id)
  });
  window.addEventListener('storage',event=>{
    if (event.key !== postKey && event.key !== switchKey) return;
    clearSession();
    post = localStorage.getItem(postKey);
    message = 'Poste actualisé. Choisissez un profil.';
    void chooseProfileList();
  });
  window.addEventListener('offline',()=>{generation++;clearSnapshot();message='Synchronisation interrompue.';showEntry('');});
  window.addEventListener('online',()=>void (session ? refresh() : chooseProfileList()));
  window.addEventListener('pagehide',()=>{
    generation++;
    pad?.destroy();
    pad = null;
    clearSnapshot();
  });
  window.addEventListener('pageshow',event=>{if (event.persisted) void (session ? refresh() : chooseProfileList());});
  document.addEventListener('visibilitychange',()=>{
    if (document.visibilityState === 'hidden' && session) {
      generation++;
      clearSnapshot();
    } else if (session) void refresh();
  });
  setInterval(()=>{if (document.visibilityState === 'visible') void refresh();},3000);
}
