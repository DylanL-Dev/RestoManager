import {employeeRoomPlacement,employeeWorkScopeKey} from '../../service-rooms/employee-placement-projection.mjs?v=rm384-placement2-lf366-policy1';
import {bindEmployeeUI,esc,mountPinPad,readServerRights,employeeOperationAllowed,employeeEscortDecision,employeeEscortActionAllowed,renderAccompanyPanel,renderArrivalsPanel,
  renderServiceShell,watchLayout} from './rm-employee-ui.mjs?v=sess2-rm364-lf405-claim1-lf366-policy1';
import {employeeRequest} from './rm-employee-api.mjs?v=sess2';
import {ROLE_LABELS,TABS,applyTheme,createClosureConfirmation,createIdleLock,idleSeconds,managerLinks,managerOrigin,nextTheme,
  renderNotice,renderOpening,renderPinScreen,renderSessionTools,svg,takePairFragment,stationOriginAllowed} from './rm-employee-session.mjs?v=sess2-rm366-lf405-claim1-lf366-policy1';
import {decodeBookingDetails} from '../../reservation-details.js?v=20261108-tables-display';
import {MINUTE,isWaiting,parisTime,roomViews} from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';

const root = document.getElementById('employeeRoot');
const request = employeeRequest(location);
const closing = createClosureConfirmation(sessionStorage,request);
const postKey = 'restomanager.employee.post';
const tokenKey = 'restomanager.employee.session';
const switchKey = 'restomanager.employee.switch';
const themeKey = 'restomanager.employee.theme';
const links = managerLinks(managerOrigin(document,location));
const modes = new Map([['floor','Live Floor'],['rush','Coup de feu'],['passage','Passage']]);
const isHistoricOrigin = location.hostname.endsWith('.github.io') ||
  location.hostname === 'restomanager-v3-supabase-integration.onrender.com' ||
  location.hostname === 'dev.livefloor.fr';

let post, session, generation = 0, pending = false, refreshing = false, snapshot, profiles = [], pad, layout;
let mode = modes.has(location.hash.slice(1)) ? location.hash.slice(1) : 'floor';
let selected = null, release = null, message = '', reassignment = null;
let floor, rush;
let walkinTable = '', walkinGuests = '2', walkinResult = null;
let floorOpen = false;
let snapshotRequestedAt = -Infinity;
let roomExpiryTimer;
const ROOM_PROJECTION_LIFETIME = 5000;
// Tables V2 (drapeau OFF par défaut). sessionSeal : identité opaque de la session, sans lien avec le jeton.
const tablesV2 = document.querySelector('meta[name="rm-employee-tables-v2"]')?.content === 'on';
let tables, tablesOpen = false, sessionSeal = null;
// LF366 — présentation V2 (OFF par défaut). Elle affiche l'état calculé ici et n'a ni réseau, ni stockage, ni droit.
// `?poste=classique`, un fichier manquant ou un ancien contrat serveur gardent l'interface actuelle.
const skinWanted = document.querySelector('meta[name="rm-employee-ui"]')?.content === 'v2' &&
  new URLSearchParams(location.search).get('poste') !== 'classique';
let skin = null;
// LF-CDF-01 B3a — Poste de commande salarié, OFF : meta rm-employee-cdf="b2" ET window.RestoCdfB2 === 1
// (aucune des deux n'est posée par la page ; OFF = aucun import CDF, aucune écriture de preuve).
const cdfWanted = () => document.querySelector('meta[name="rm-employee-cdf"]')?.content === 'b2' && window.RestoCdfB2 === 1;
// Preuve estampillée À L'APPLICATION de chaque instantané (contrat strict de la façade B2R2), mémoire seule.
let cdfApplied = null, cdfApplySeq = 0;
// B3aR1 — Époque de périmètre MONOTONE : +1 à chaque transition de périmètre (A↔B, A↔aucun, purge), même si la
// clé revient à l'identique (A→B→A). Capturée AU GESTE avec l'intention : un retour à A ne revalide jamais une
// ancienne demande. Une vraie demande V2 est « consommée » une seule fois (jamais relancée par un redessin).
let scopeEpoch = 0, rushGesture = 0;
let rushDemand = mode === 'rush';                    // V2 : intention explicite (geste, ou #rush au chargement/rechargement)
if (skinWanted) {
  try {
    const {createStationSkin} = await import('../employee-v2/station-v2.mjs?v=stn2');
    skin = await createStationSkin(window,{root,redraw:()=>draw(),runCard,openWalkin,
      dismiss:()=>{selected = release = reassignment = null;draw();}});
  } catch { skin = null; }
}

// Measure freshness from request start, never from mutable wall-clock or stored claim data.
const escortFresh = () => Boolean(snapshot && navigator.onLine !== false && document.visibilityState === 'visible' &&
  (snapshot.escort_hold === undefined || performance.now() - snapshotRequestedAt < 5000));
const roomProjectionFresh = () => Boolean(snapshot && online() && document.visibilityState === 'visible' &&
  performance.now() - snapshotRequestedAt < ROOM_PROJECTION_LIFETIME);
const escortDecision = (row,rights = readServerRights(snapshot?.rights)) =>
  employeeEscortDecision(snapshot?.escort_hold,row,rights,escortFresh());
const escortAllows = (operation,row) => employeeEscortActionAllowed(snapshot?.escort_hold,operation,row,readServerRights(snapshot?.rights),escortFresh());
let lastMarkup;
// Session UI (RM-RELEASE-05-SESSIONS): opening tab, profile awaiting its PIN, locked profile.
let tab = 'restaurant', lockedProfile = null, loadingProfiles = false, idle;
let theme = applyTheme(document,localStorage.getItem(themeKey));
let afterClose = null, finishingClose = false;
const online = () => navigator.onLine !== false;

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

function showEntry(content = '') {
  // Waiting screen (historic origin, interrupted sync). Actions are passed as markup.
  paint((skin?.notice ?? renderNotice)({title:'Poste du service',message,online:online(),theme,actions:content}));
}

function showOpening() {
  if (closing.pending()) {showClosing(); return;}
  if (pad) return;
  idle?.disarm();
  paint((skin?.opening ?? renderOpening)({tab,paired:Boolean(post),profiles,links,message,online:online(),theme,loading:loadingProfiles}));
}
const showPairing = showOpening;
const showProfiles = showOpening;

function hideFloor() {
  if (floorOpen) floor?.close({purge:true});
  floorOpen = false;
  tablesOpen = false;
  tables?.close();
}

function clearSnapshot() {
  hideFloor();
  snapshot = null;
  cdfApplied = null;
  scopeEpoch++;
  snapshotRequestedAt = -Infinity;
  clearTimeout(roomExpiryTimer);
  rush?.close();
  selected = release = reassignment = null;
  lastMarkup = null;
  walkinResult = null;
  skin?.reset();
  root.replaceChildren();
}

function clearSession() {
  generation++;
  session = sessionSeal = null;
  sessionStorage.removeItem(tokenKey);
  walkinTable = ''; walkinGuests = '2';
  pad?.destroy();
  pad = null;
  profiles = [];
  idle?.disarm();
  clearSnapshot();
}

async function chooseProfileList() {
  if (closing.pending()) {showClosing(); return;}
  if (!post) { showPairing(); return; }
  const expected = generation;
  loadingProfiles = !profiles.length;
  showProfiles();
  const value = await request('profiles',{post});
  if (olderResponse(expected) || session) return;
  loadingProfiles = false;
  if (value.ok === false && value.code === 'unavailable') message = 'Profils indisponibles. Vérifiez la connexion puis actualisez.';
  profiles = Array.isArray(value.profiles) ? value.profiles.filter(p=>ROLE_LABELS[p.role])
    .map(p=>({...p,roleLabel:ROLE_LABELS[p.role]})) : [];
  showProfiles();
}

function startPin(id,{locked = false} = {}) {
  const profile = (locked ? lockedProfile : null) ?? profiles.find(row=>row.id === id);
  if (closing.pending() || !profile || !post || session || (profile.locked && !locked)) return;
  const expected = ++generation;
  const station = post;
  pad?.destroy();
  pad = null;
  lastMarkup = null;
  paint((skin?.pin ?? renderPinScreen)({locked,online:online(),theme,message}));
  pad = mountPinPad(root.querySelector('#employeePin'),{
    profile,
    verify:async (pin,isCurrent)=>{
      if (!online()) return {ok:false};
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
      sessionSeal = crypto.randomUUID();
      rushDemand = mode === 'rush';                  // déverrouillage PIN = reprise explicite du mode courant
      sessionStorage.setItem(tokenKey,session);
      localStorage.setItem(switchKey,crypto.randomUUID());
      lockedProfile = {...profile,locked:false};
      message = '';
      idle?.arm();
      void refresh();
    },
    onCancel:()=>{
      generation++;
      pad = null;
      lockedProfile = null;
      message = '';
      void chooseProfileList();
    }
  });
}

function showOfflineSession() {
  message = 'Hors ligne : les vues du service sont masquées et les actions suspendues. Reprise automatique au retour du réseau.';
  showEntry(`<button class="rmemp-btn" type="button" data-rmemp-action="lock">${svg('lock')}Verrouiller</button>
  <button class="rmemp-btn" type="button" data-rmemp-action="switch-user">Changer d’utilisateur</button>`);
}

function showClosing(waiting = false) {
  message = waiting ? 'Fermeture de la session en cours…'
    : 'Vue du service masquée. Fermeture non confirmée : reconnectez-vous au réseau puis réessayez.';
  showEntry(waiting ? '' : '<button class="rmemp-btn" type="button" data-rmemp-action="retry-close">Réessayer la fermeture</button>');
}

async function finishClosing() {
  if (!closing.pending() || finishingClose) return;
  finishingClose = true;
  try {
    showClosing(online());
    if (!online() || !await closing.confirm()) {
      showClosing();
      return;
    }
    const done = afterClose;
    afterClose = null;
    message = '';
    if (done) await done();
    else await chooseProfileList();
  } finally { finishingClose = false; }
}

async function closeBefore(next) {
  if (closing.pending()) return;
  if (!session) {await next(); return;}
  closing.start(post,session);
  afterClose = next;
  clearSession();
  await finishClosing();
}

function lock(reason = '') {
  if (!session) return;
  const profile = lockedProfile;
  void closeBefore(async()=>{
    lockedProfile = profile;
    message = reason;
    if (profile && typeof profile.id === 'string' && profile.id) startPin(profile.id,{locked:true});
    else {
      lockedProfile = null;
      await chooseProfileList();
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
    const scopedRights=readServerRights(value.rights);
    const details = decodeBookingDetails(scopedRights.workPolicy!==undefined&&!scopedRights.canViewAllergies?'':row.service_notes ?? '',row.hotel_room);
    return {...row,...time,id:row.id,client:row.guest_name,guests:row.party_size,hotelRoom:row.hotel_room,
      type:details.type,notes:details.notes,allergies:details.allergies,walkIn:Boolean(row.walkin_type),
      seatedAt:row.seated_at,duration:(Date.parse(row.ends_at)-Date.parse(row.starts_at))/MINUTE,
      tables:row.table_ids.map(id=>byId.get(id)?.number).filter(Number.isInteger)};
  });
  const roomPlacement = employeeRoomPlacement({...value,fresh:roomProjectionFresh()},tables);
  return {tables,byId,roomPlacement,rooms:[...roomMap.values()],reservations,links:(value.links ?? []).map(pair=>pair.map(id=>byId.get(id)?.number)).filter(pair=>pair.every(Number.isInteger)),now:parisTime(new Date(value.at))};
}

function arrivalsFor(current,rights) {
  return current.reservations.filter(isWaiting).map(row=>({
    id:row.id,name:row.client,pax:row.guests,time:row.time,origin:row.type,room:row.hotelRoom,
    rankIds:[rights.rankId],state:row.status === 'arrived' ? 'arrived' : 'expected',
    escortDecision:escortDecision(row,rights),
    allergy:row.allergies,note:row.notes,walkIn:row.walkIn,assignedOnly:true,
    claimedBy:row.claimed && !row.own_claim ? 'Un autre poste' : null,
    proposals:row.own_claim && ['legacy','resume'].includes(escortDecision(row,rights)) ? [{tableId:row.table_ids[0],label:row.table_ids.map(id=>current.byId.get(id)?.label).join(' + '),
      detail:'Affectation actuelle'}] : []
  }));
}

function walkinTables(current) {
  return current.roomPlacement.newTables.filter(table=>!current.reservations.some(row=>
    row.status==='seated' && row.tables.includes(table.number)));
}

function walkinForm(current) {
  if (snapshot.rights?.can?.reconcileWalkin===true) {
    const label = walkinResult?.outcome==='installed' ? 'Passage installé.' : 'Demande annulée avant installation.';
    return walkinResult
      ? `<section aria-label="Résultat du passage"><p>${label}</p>
        <button class="rmemp-btn p" type="button" data-rmemp-action="ack-walkin" ${pending?'disabled':''}>Confirmer le résultat</button></section>`
      : `<section aria-label="Passage en attente"><p>Installation à vérifier</p>
        <button class="rmemp-btn p" type="button" data-rmemp-action="retry-walkin" ${pending?'disabled':''}>Vérifier la demande</button></section>`;
  }
  if (snapshot.rights?.can?.walkinExterior!==true) return '';
  const tables = walkinTables(current);
  if (!tables.length) return '<p>Aucune table proposée pour un nouveau passage.</p>';
  return `<form id="employeeWalkin">
    <h2>Passage sans réservation</h2><p>Client extérieur · une seule table</p>
    <label>Table <select name="table" required><option value="">Choisir une table</option>${tables.map(t=>
      `<option value="${esc(t.id)}" ${t.id===walkinTable?'selected':''}>${esc(t.label)} · ${esc(t.roomName)} · ${esc(t.capacity)} places</option>`).join('')}</select></label>
    <label>Couverts <input name="guests" type="number" inputmode="numeric" min="1" max="50" required value="${esc(walkinGuests)}"></label>
    <button class="rmemp-btn p" type="submit" ${pending?'disabled':''}>Installer le passage</button>
  </form>`;
}

function openWalkin(tableId) {
  if (!roomProjectionFresh() || snapshot?.rights?.can?.walkinExterior!==true || !walkinTables(model(snapshot)).some(t=>t.id===tableId)) return;
  hideFloor();
  mode = 'passage'; walkinTable = tableId; message = '';
  history.replaceState(null,'','#passage');
  draw();
  root.querySelector('#employeeWalkin [name="guests"], [data-rmemp-action="retry-walkin"]')?.focus();
}

// The server owns the unresolved attempt. Keep neither its input nor its
// outcome in browser storage, and drop transient results on scope/session loss.
async function runWalkin(perform) {
  if (pending || !session || !snapshot || !online()) return;
  const expected = ++generation;
  const identity = {post,session};
  const call = (operation, payload = {})=>request(operation,{...identity,...payload});
  const current = ()=>!olderResponse(expected);
  pending = true;
  message = '';
  draw();
  try {
    await perform(call,current);
  } finally {
    pending = false;
    draw();
    await refresh();
  }
}

function submitWalkin(form) {
  if (!roomProjectionFresh() || snapshot?.rights?.can?.walkinExterior!==true) return;
  const table = walkinTables(model(snapshot)).find(t=>t.id===form.elements.table.value);
  const guests = form.elements.guests.valueAsNumber;
  if (!table || !Number.isInteger(guests) || guests<1 || guests>50 || guests>table.capacity) {
    message = 'Choisissez une table et un nombre de couverts compatible.'; draw(); return;
  }
  const employee = snapshot.rights?.employeeId;
  const command = {command:crypto.randomUUID(),table:table.id,guests,service:`${snapshot.service.day}:${snapshot.service.key}`,contract:2};
  return runWalkin(async(call,current)=>{
    const prepared = await call('walkin-prepare',command);
    if (!current()) return;
    if (!prepared.ok || prepared.outcome!=='prepared') {
      message = prepared.code==='upgrade' ? 'Rechargez le poste avant une nouvelle installation.' :
        prepared.code==='conflict' ? 'Installation refusée. Vérifiez le service et la table.' : 'Vérifiez la demande avant une nouvelle installation.';
      return;
    }
    const installed = await call('walkin-exterior',command);
    if (!current()) return;
    if (!installed.ok || installed.outcome!=='installed' || !employee || installed.employee!==employee ||
        snapshot?.rights?.employeeId!==employee || installed.command!==command.command ||
        typeof installed.proof!=='string' || !/^[a-f0-9]{64}$/.test(installed.proof)) {
      message = 'Résultat à vérifier avant une nouvelle installation.';
      return;
    }
    walkinTable = '';
    const answer = await call('walkin-auto-ack',{command:command.command,employee,proof:installed.proof});
    if (!current()) return;
    message = answer.ok ? 'Passage installé.' : 'Passage installé. Vérifiez le résultat si la demande reste en attente.';
  });
}

function reconcileWalkin() {
  if (snapshot?.rights?.can?.reconcileWalkin!==true) return;
  return runWalkin(async(call,current)=>{
    const result = await call('walkin-reconcile');
    if (!current()) return;
    if (result.ok && ['installed','cancelled'].includes(result.outcome) && typeof result.command==='string') {
      walkinResult = {command:result.command,outcome:result.outcome};
    } else message = 'Résultat indisponible. Vérifiez avec le responsable.';
  });
}

function acknowledgeWalkin() {
  if (snapshot?.rights?.can?.reconcileWalkin!==true || !walkinResult) return;
  const result = walkinResult;
  return runWalkin(async(call,current)=>{
    const answer = await call('walkin-ack',{command:result.command});
    if (!current()) return;
    if (answer.ok) {
      walkinResult = null;
      message = result.outcome==='installed' ? 'Passage installé.' : 'Demande annulée avant installation.';
    } else message = 'Confirmation indisponible. Réessayez.';
  });
}

function draw() {
  if (!snapshot) return;
  const rights = readServerRights(snapshot.rights);
  const scope = rights.defaultScope;
  if (!scope) {
    // B3aR2 — Premier VRAI instantané sans périmètre (preuve non autorisée) : la demande initiale (#rush, PIN)
    // est ANNULÉE, jamais reportée sur un rang attribué plus tard ; V2 revient au Live Floor. Un périmètre
    // encore inconnu (aucun instantané : chargement, service indisponible) ne passe pas ici et la conserve.
    rushDemand = false;
    if (skin && mode === 'rush') {mode = 'floor';history.replaceState(null,'','#floor');}
    paint((skin?.notice ?? renderNotice)({title:'Votre périmètre de service reste à définir.',
      text:'Votre espace personnel est ouvert. Le responsable définit vos accès dans Gestion → Mon établissement → Équipe et accès.',
      online:online(),theme,message,
      actions:`<button class="rmemp-btn" type="button" data-rmemp-action="refresh">${svg('refresh')}Actualiser</button>
      <button class="rmemp-btn" type="button" data-rmemp-action="lock">${svg('lock')}Verrouiller</button>
      <button class="rmemp-btn" type="button" data-rmemp-action="switch-user">Changer d’utilisateur</button>`}));
    return;
  }
  const current = model(snapshot);
  const arrivals = arrivalsFor(current,rights);
  const arrival = arrivals.find(row=>row.id === selected && row.proposals.length);
  const menu = `<nav class="employee-modes" aria-label="Modes du service">${[...modes].map(([key,title])=>
    `<button class="rmemp-btn" type="button" data-rmemp-action="mode" data-mode="${key}" ${mode === key ? 'aria-current="page"' : ''}>${title}</button>`).join('')}</nav>`;
  const arrivalHtml = arrival ? renderAccompanyPanel({arrival,rights,scope,
    extraAction: mode === 'floor' && employeeOperationAllowed(rights,'reassignment') && !arrival.walkIn ? tableChangePanel(arrival) : ''}) : renderArrivalsPanel({arrivals,rights,scope});
  // Hors présentation V2 (contrat serveur ancien) : aucune ouverture automatique, la demande est consommée.
  if (!(skin && rights.workPolicy === 1)) rushDemand = false;
  if (skin && rights.workPolicy === 1) {
    lastMarkup = null;
    skin.service({
      key:JSON.stringify([employeeWorkScopeKey(snapshot),sessionSeal]),rights,scope,mode,snapshot,current,arrivals,message,pending,theme,
      online:online(),fresh:tablesFresh(),decodeDetails:decodeBookingDetails,allowed:tablesAllowed,
      arrivalPanel:arrival ? arrivalHtml : '',
      departure:current.reservations.find(row=>row.id === release && row.status === 'seated') ?? null,
      walkinTables:roomProjectionFresh() && snapshot.rights?.can?.walkinExterior === true ? walkinTables(current) : [],
      walkin:{allowed:snapshot.rights?.can?.walkinExterior === true,pending:snapshot.rights?.can?.reconcileWalkin === true,
        result:walkinResult?.outcome ?? null,table:walkinTable,guests:walkinGuests}
    });
    // Ouverture seulement sur demande explicite non encore consommée : un rafraîchissement ou un redessin
    // (skin.rushOpen faux après fermeture) ne relance JAMAIS Coup de feu sans geste.
    if (mode === 'rush' && skin.rushOpen) rushDemand = false;
    else if (mode === 'rush' && rushDemand) {rushDemand = false;startRush();}
    return;
  }
  const visiblePassages = current.reservations.filter(row=>row.walkIn && row.status === 'seated');
  const rooms = mode === 'passage'
    ? `${walkinForm(current)}<h2>Passages installés</h2><ul class="employee-table-list">${visiblePassages.map(row=>`<li>${esc(row.client)} · ${row.guests} pers.</li>`).join('')}</ul>
        ${visiblePassages.length ? '' : '<p>Aucun passage installé dans ce service.</p>'}`
    : roomViews(current).map(room=>`<section><h3>${esc(room.name)}${room.serviceRoomState?` · ${esc(room.serviceRoomState)}`:''}</h3><ul class="employee-table-list">${room.tables.map(({table,state})=>{
        const occupied = current.reservations.find(row=>row.status === 'seated' && row.tables.includes(table.number));
        const button = occupied && employeeOperationAllowed(rights,'release') ? release === occupied.id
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
    ${tablesV2 && mode === 'floor' && rights.workPolicy === 1 ? '<button class="rmemp-btn" type="button" data-rmemp-action="open-tables">Ouvrir les tables</button>' : ''}
    ${mode === 'rush' ? '<button class="rmemp-btn" type="button" data-rmemp-action="open-rush">Ouvrir Coup de feu</button>' : ''}
    ${rooms}</div>`;
  paint(renderServiceShell({layout,rights,scope,serviceLabel:modes.get(mode),
    serviceTime:snapshot.service.key === 'dinner' ? 'Dîner' : 'Déjeuner',panelHtml:arrivalHtml,planHtml:content,
    navigationHtml:menu+renderSessionTools({online:online(),theme}),allowExit:false}));
}

function repaintSnapshot() {
  rush?.update?.();
  draw();
  if (floorOpen || tablesOpen || rush) window.dispatchEvent(new Event('restomanager:employee-snapshot'));
}

async function refresh() {
  if (pending || refreshing || !session || navigator.onLine === false) return;
  const expected = generation;
  const started = performance.now();
  refreshing = true;
  try {
    const value = await request('snapshot',{post,session});
    if (olderResponse(expected)) return;
    if (!value.ok) {
      clearSnapshot();
      if (value.code === 'unavailable') {
        message = 'Synchronisation interrompue. Reprise automatique dès que le service répond.';
        showEntry(`<button class="rmemp-btn" type="button" data-rmemp-action="refresh">${svg('refresh')}Réessayer</button>
          <button class="rmemp-btn" type="button" data-rmemp-action="lock">${svg('lock')}Verrouiller</button>
          <button class="rmemp-btn" type="button" data-rmemp-action="switch-user">Changer d’utilisateur</button>`);
      } else {
        clearSession();
        lockedProfile = null;
        message = 'Session terminée. Choisissez un profil.';
        await chooseProfileList();
      }
      return;
    }
    const before = employeeWorkScopeKey(snapshot);
    snapshot = value;
    if (employeeWorkScopeKey(value) !== before) scopeEpoch++;   // toute transition, y compris vers/depuis aucun
    // B3a : l'hôte lie l'instantané appliqué à la session et au périmètre EXACTS de ce moment (ON seulement).
    if (cdfWanted()) cdfApplied = sessionSeal ? Object.freeze({seal:sessionSeal,scopeKey:employeeWorkScopeKey(value),generation:++cdfApplySeq}) : null;
    snapshotRequestedAt = started;
    clearTimeout(roomExpiryTimer);
    roomExpiryTimer = setTimeout(repaintSnapshot, ROOM_PROJECTION_LIFETIME - (performance.now() - started) + 1);
    // A changed, revoked or expired claim cannot keep an open install panel.
    if (value.escort_hold !== undefined && selected !== null && escortDecision(value.reservations.find(row=>row.id === selected)) !== 'resume') {
      selected = reassignment = null;
    }
    // After a reload the profile is known from the server rights only (needed to lock).
    if (!lockedProfile || lockedProfile.id !== value.rights?.employeeId) {
      const rights = value.rights ?? {};
      lockedProfile = {id:rights.employeeId,displayName:rights.displayName,role:rights.role,
        roleLabel:rights.roleLabel,rankColor:rights.rank?.color};
    }
    if (before && before !== employeeWorkScopeKey(snapshot)) {
      hideFloor();
      rush?.close();
      selected = release = reassignment = null;
      walkinResult = null;
    }
    repaintSnapshot();
  } finally {
    refreshing = false;
    if (olderResponse(expected) && session) void refresh();
  }
}

function tableChangePanel(arrival) {
  const row = snapshot?.reservations.find(item=>item.id === arrival.id);
  const rights=readServerRights(snapshot?.rights);
  if (!employeeOperationAllowed(rights,'reassignment')||!row?.own_claim || row.table_ids.length !== 1) return '';
  const menu = reassignment?.id === row.id && reassignment.version === row.version ? reassignment : null;
  if (!menu) return '<button type="button" class="rmemp-btn ghost" data-rmemp-action="offer-reassignment">Changer de table</button>';
  return `<section aria-label="Changer de table"><p>Tables disponibles dans ton ${rights.defaultScope==='all'?'service':'rang'}</p>
    ${menu.choices.length ? menu.choices.map(table=>`<button type="button" class="rmemp-btn" data-rmemp-action="confirm-reassignment"
    data-table-id="${esc(table.id)}">Choisir ${esc(table.label)} · ${esc(table.room)}</button>`).join('') :
    '<p role="status">Aucune autre table compatible. La table actuelle est conservée.</p>'}
    <button type="button" class="rmemp-btn ghost" data-rmemp-action="cancel-reassignment">Garder la table actuelle</button></section>`;
}

async function changeTable(destination = null) {
  const row = snapshot?.reservations.find(item=>item.id === selected);
  if (!row?.own_claim || !escortAllows('reassignment',row) || mode !== 'floor' || !employeeOperationAllowed(readServerRights(snapshot?.rights),'reassignment') ||
      pending || navigator.onLine === false) return;
  const current=model(snapshot);
  if (destination && !(reassignment?.id === row.id && reassignment.version === row.version &&
      reassignment.choices.some(item=>item.id === destination)&&current.roomPlacement.permitsNew([current.byId.get(destination)?.number]))) return;
  if(!destination&&!current.roomPlacement.ready){message='Disponibilité des salles à vérifier.';draw();return;}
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
      reassignment = {id:row.id,version:row.version,choices:Array.isArray(value.choices) ? value.choices.filter(item=>current.roomPlacement.permitsNew([current.byId.get(item.id)?.number])) : []};
    }
  } finally {
    pending = false;
    if (!olderResponse(expected)) draw();
    void refresh();
  }
}

async function action(operation,id) {
  const row = snapshot?.reservations.find(item=>item.id === id);
  if (!row || pending || navigator.onLine === false || !employeeOperationAllowed(readServerRights(snapshot?.rights),operation)) return;
  if (operation === 'accompany' && escortDecision(row) === 'resume') {resumeReservation(row.id);return;}
  if (['accompany','install','cancel-claim'].includes(operation) && !escortAllows(operation,row)) {
    selected = reassignment = null;
    message = 'Prise en charge à vérifier. Actualisez le service.';
    draw();void refresh();return;
  }
  reassignment = null;
  const expected = ++generation;
  pending = true;
  message = '';
  try {
    const result = await request('action',{post,session,action:operation,reservation:id,version:row.version});
    if (olderResponse(expected)) return;
    if (!result.ok) {
      if (snapshot?.escort_hold !== undefined) selected = reassignment = null;
      message = result.code === 'conflict' ? 'Le dossier a changé ou la table est indisponible.' : 'Action indisponible.';
    }
    if (operation === 'accompany' && result.ok) selected = id;
    if (['install','cancel-claim'].includes(operation) && result.ok) selected = null;
    release = null;
  } finally {
    pending = false;
    await refresh();
  }
}

async function switchUser() {
  await closeBefore(async()=>{
    clearSession();
    lockedProfile = null;
    tab = 'restaurant';
    localStorage.setItem(switchKey,crypto.randomUUID());
    message = '';
    await chooseProfileList();
  });
}

function resumeReservation(id) {
  const row = snapshot?.reservations.find(item=>item.id === id);
  if (!row || pending || escortDecision(row) !== 'resume') return false;
  hideFloor();selected = row.id;reassignment = null;draw();return true;
}

function openReservation(id) {
  const row = snapshot?.reservations.find(item=>item.id === id);
  if (!row||!employeeOperationAllowed(readServerRights(snapshot?.rights),row.status==='seated'?'release':'accompany')) return false;
  const decision = escortDecision(row);
  if (row.status !== 'seated' && decision === 'resume') return resumeReservation(id);
  if (row.status !== 'seated' && !['legacy','acquire'].includes(decision)) {void refresh();return false;}
  hideFloor();
  if (row.status === 'seated') {release = row.id;draw();}
  else if (row.own_claim) {selected = row.id;draw();}
  else void action('accompany',row.id);
  return true;
}

async function openFloor() {
  const expected = generation;
  const {createEmployeeFloor} = await import('./rm-employee-floor.mjs?v=rm384r2-lf405-claim1-lf366-policy1-lf440future1-lf454fs1-lffiche1');
  if (olderResponse(expected) || !employeeWorkScopeKey(snapshot) || !readServerRights(snapshot?.rights).defaultScope || mode !== 'floor') return;
  floor ??= createEmployeeFloor({
    read:()=>snapshot ? {...snapshot, ...model(snapshot), fresh:escortFresh()} : null,
    exit:()=>{hideFloor();draw();},
    openReservation,openWalkin
  });
  floor.open();
  floorOpen = true;
}

// Tables V2 : les gestes sont ceux du plan (openReservation). Le droit est relu à l'affichage et au clic.
const TABLES_OPERATIONS = {accompany:['accompany'],install:['accompany','install'],'check-departure':['release']};
const tablesFresh = () => escortFresh() && roomProjectionFresh();
function tablesAllowed(id,ref) {
  const row = snapshot?.reservations.find(item=>item.id === ref.reservationId);
  const operations = Object.hasOwn(TABLES_OPERATIONS,id) ? TABLES_OPERATIONS[id] : null;
  const rights = readServerRights(snapshot?.rights);
  if (!row || !operations || pending || !tablesFresh() || rights.workPolicy !== 1 || !operations.every(key=>employeeOperationAllowed(rights,key))) return false;
  if (id === 'check-departure') return row.status === 'seated';
  // Accompagner ou installer : l'état de la salle doit être attesté dans cette même réponse.
  const current = model(snapshot), placement = current.roomPlacement, numbers = current.reservations.find(item=>item.id === row.id).tables;
  if (placement.enabled !== true || placement.ready !== true || !numbers.length || !placement.permitsExisting(numbers,{...row,tables:numbers})) return false;
  return row.status !== 'seated' && (id === 'install' ? row.own_claim === true : row.claimed === false) && escortAllows(id,row);
}
async function runTablesAction(id,ref) {
  const seal = sessionSeal, scope = employeeWorkScopeKey(snapshot);
  await refresh(); // relecture du serveur avant le geste ; le serveur revérifie ensuite l'action et sa version
  if (!tablesOpen || seal !== sessionSeal || scope !== employeeWorkScopeKey(snapshot)) return;
  if (!tablesAllowed(id,ref) || !openReservation(ref.reservationId)) throw Error('Action refusée');
}
// Carte ou plan V2 : même geste que le plan Live Floor, après une relecture du serveur.
async function runCard(id,ref) {
  const seal = sessionSeal, scope = employeeWorkScopeKey(snapshot);
  message = '';
  await refresh();
  if (!snapshot || seal !== sessionSeal || scope !== employeeWorkScopeKey(snapshot)) return;
  if (!tablesAllowed(id,ref) || !openReservation(ref.reservationId)) {message = 'Action non confirmée. Vérifiez l’état de la table.';draw();}
}
function startRush() {
  void openRush().catch(()=>{message='Coup de feu indisponible.';if (skin) mode = 'floor';draw();});
}
async function openTables() {
  const expected = generation, seal = sessionSeal;
  if (!tablesV2) return;
  if (!tables) {
    const {createStationTables} = await import('../tables-v2/tables-station.mjs?v=rmtv1');
    const created = await createStationTables(window,{
      root,decodeDetails:decodeBookingDetails,
      session:()=>snapshot && sessionSeal ? {payload:snapshot,fresh:tablesFresh(),updatedAt:Date.parse(snapshot.at),generation:sessionSeal} : null,
      actions:{allowed:tablesAllowed,run:runTablesAction},
      exit:()=>{tablesOpen = false;draw();root.querySelector('[data-rmemp-action="open-tables"]')?.focus();}
    });
    tables ??= created;
  }
  if (olderResponse(expected) || !seal || seal !== sessionSeal || !employeeWorkScopeKey(snapshot) || mode !== 'floor' || floorOpen) return;
  tablesOpen = tables.open();
  if (!tablesOpen) throw Error('Tables V2 non montées');
}

const emptyRush = ()=>({
  scope:null,loaded:false,fresh:false,rooms:[],tables:[],reservations:[],now:parisTime(new Date())
});

// Lecture commune au Coup de feu Express et au Poste de commande (extraite telle quelle d'openRush),
// plus la preuve d'application (ignorée par Express).
function rushRead() {
  const scope=employeeWorkScopeKey(snapshot),rights=readServerRights(snapshot?.rights);
  if (!scope||!rights.defaultScope) return emptyRush();
  return {...model(snapshot),
    scope,scopeLabel:rights.defaultScope==='all'?'Tout le service':'Mon rang',
    counts:snapshot.counts,notifications:snapshot.notifications,loaded:true,fresh:escortFresh(),escortHold:snapshot.escort_hold,
    employeeRights:readServerRights(snapshot.rights),
    ...(cdfApplied ? {applied:cdfApplied} : {}),
    updatedAt:Date.parse(snapshot.at),employeeScope:{start:Date.parse(snapshot.service.from),end:Date.parse(snapshot.service.to)}};
}

// Lecture du Poste de commande : celle d'Express + le service au format du modèle CDF (heures Paris).
function cdfRead() {
  const value = rushRead();
  if (!value.loaded || !snapshot?.service) return value;
  const at = iso=>parisTime(new Date(iso)).time;
  return {...value,service:{key:snapshot.service.key ?? null,start:at(snapshot.service.from),end:at(snapshot.service.to)}};
}

// Contexte EXACT capturé avant chaque attente : sceau, clé de périmètre, génération, drapeau.
// Un rafraîchissement réel peut changer employeeWorkScopeKey SANS changer generation : on compare la clé
// exacte, jamais une simple présence.
function rushContext() {
  return Object.freeze({seal:sessionSeal,scope:employeeWorkScopeKey(snapshot),generation,cdf:cdfWanted(),
    epoch:scopeEpoch,gesture:++rushGesture});
}
function intentStillValid(c) {
  return typeof c.seal === 'string' && c.seal !== '' && sessionSeal === c.seal &&
    typeof c.scope === 'string' && c.scope !== '' && employeeWorkScopeKey(snapshot) === c.scope && scopeEpoch === c.epoch &&
    !olderResponse(c.generation) && Boolean(readServerRights(snapshot?.rights).defaultScope) && mode === 'rush' &&
    cdfWanted() === c.cdf;
}
const sameRushContext = c => intentStillValid(c) && !rush;
// Demande périmée abandonnée : en V2, le mode Coup de feu ne reste pas « ouvert » sans rien monté (sinon un
// redessin relancerait). Une demande plus récente (nouveau geste) n'est jamais annulée par une ancienne.
function abandonRush(c) {
  if (!skin || rush || c.gesture !== rushGesture || !snapshot || mode !== 'rush') return;
  mode = 'floor';history.replaceState(null,'','#floor');draw();
}

// Poste de commande : 'mounted' | 'abandon' (contexte changé : RIEN n'est ouvert, pas de repli) |
// 'unavailable' (module ou façade indisponible : repli Express autorisé après nouvelle vérification).
// Feuille de style du Poste de commande, chargée UNE fois et seulement à l'ouverture ON (même origine).
let cdfStyle = null;
function loadCdfStyle() {
  cdfStyle ??= new Promise((resolve,reject)=>{
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../coupdefeu/cdf.css?v=lfcdf-r1',import.meta.url).href;
    link.onload = ()=>resolve();
    link.onerror = ()=>{link.remove();cdfStyle = null;reject(Error('cdf.css'));};
    document.head.append(link);
  });
  return cdfStyle;
}
async function openCommandPost(c) {
  let modules;
  try {
    modules = await Promise.all([import('../coupdefeu/cdf-station-adapter.mjs?v=lfcdf-r1'),import('../coupdefeu/cdf-view.mjs?v=lfcdf-r1'),loadCdfStyle()]);
  } catch { return sameRushContext(c) ? 'unavailable' : 'abandon'; }
  if (!sameRushContext(c)) return 'abandon';
  const [{mountStationPosteCommande},{mountCommandView}] = modules;
  const host = document.createElement('div');
  host.className = 'rmemp-cdf';
  document.body.append(host);
  // Fermeture unique. `internal` : la vue choisit elle-même le mode suivant. Sinon (rafraîchissement A→B/aucun,
  // purge, changement de mode) : V2 revient au Live Floor comme Express (visibility), classique garde son mode.
  let closed = false;
  const close = (internal = false)=>{
    if (closed) return;
    closed = true;
    mounted?.destroy();host.remove();root.hidden = false;
    if (rush === handle) rush = null;
    skin?.rush(false);
    if (!internal && skin && snapshot && mode === 'rush') {mode = 'floor';history.replaceState(null,'','#floor');draw();}
  };
  // Retour au Live Floor par la navigation de la vue (même effet que l'onglet « Live Floor » de la station).
  host.addEventListener('click',event=>{
    if (!event.target.closest?.('a[href="#floor"]')) return;
    event.preventDefault();
    close(true);mode = 'floor';selected = release = reassignment = null;history.replaceState(null,'','#floor');draw();
  });
  const mounted = mountStationPosteCommande(host,{win:window,enabled:true,mountView:mountCommandView,
    nav:[{label:'Live Floor',href:'#floor',icon:'map'},{label:'Coup de feu',href:'#rush',icon:'zap',current:true}],station:{
    read:cdfRead,
    escortDecision:row=>escortDecision(row),
    // Même ordre que l'hôte Express (L1089) : fermer, puis la fiche existante de la station.
    openReservation:id=>{close(true);mode = 'floor';history.replaceState(null,'','#floor');return openReservation(id);},
    session:()=>sessionSeal,
    context:()=>({seal:sessionSeal,scopeKey:employeeWorkScopeKey(snapshot),generation:cdfApplySeq}),
    scopeState:()=>!snapshot ? 'loading' : readServerRights(snapshot.rights).defaultScope ? 'ok' : 'none',
    walkinExterior:()=>roomProjectionFresh() && snapshot?.rights?.can?.walkinExterior===true,
    openPassage:()=>{close(true);mode = 'passage';selected = release = reassignment = null;history.replaceState(null,'','#passage');draw();return true;}
  }});
  if (!mounted) {host.remove();return 'unavailable';}
  // skin.rushOpen synchronisé (V2) : ouvert ⇒ vrai, fermé ⇒ faux. update() ne remonte jamais.
  const handle = {open:()=>{host.hidden = false;root.hidden = true;skin?.rush(true);},close:()=>close(false),update:()=>mounted.update()};
  rush = handle;
  rush.open();
  return 'mounted';
}

// c = intention capturée AU GESTE (openRush). Une intention périmée (A alors que le contexte est B) est
// rejetée : elle n'ouvre jamais B sans nouveau geste.
async function openRushOnce(c) {
  if (!intentStillValid(c)) { abandonRush(c); return; }
  if (rush) { rush.open(); return; }
  if (c.cdf) {
    const outcome = await openCommandPost(c);
    if (outcome === 'mounted') return;
    if (outcome === 'abandon' || !sameRushContext(c)) { abandonRush(c); return; }   // aucun repli
  }
  const {mountExpress} = await import('../../service-v3-express.mjs?v=2027.4-ops051-lf19-passage3-menu1-arr1-cfux1-emp1-rm05c1-lf382-rm384r2-lf405-claim1-lf366-policy1-lfexpressfocus1-lfcdfr1');
  // Repli (ou chemin historique) : même contexte exact qu'avant CHAQUE attente, aucun montage existant.
  if (!sameRushContext(c)) { abandonRush(c); return; }
  rush = mountExpress(document.body,null,{employee:{
    empty:emptyRush,
    read:rushRead,
    visibility:open=>{
      if (!skin) {root.hidden = open;return;}
      skin.rush(open);
      // Fermé depuis Coup de feu : retour au Live Floor. Une session masquée ou terminée ne redessine rien.
      if (!open && snapshot && mode === 'rush') {mode = 'floor';history.replaceState(null,'','#floor');draw();}
    },
    escortDecision:row=>escortDecision(row),
    openReservation
  }});
  rush.open();
}

// Exclusivité : les ouvertures sont SÉRIALISÉES (startRush, action open-rush, changement de mode) ; chacune
// porte l'intention capturée à SON geste. Deux ouvertures de la même génération ⇒ un seul montage ; A→B,
// perte de périmètre ou déconnexion pendant un import ⇒ l'ouverture en cours ET celles en file (intention A)
// abandonnent ; seule une nouvelle demande faite sous B ouvre B.
let rushQueue = Promise.resolve();
function openRush() {
  const intent = rushContext();                      // capturée au geste, avant toute attente
  const next = rushQueue.then(()=>openRushOnce(intent));
  rushQueue = next.catch(()=>{});
  return next;
}

if (isHistoricOrigin || !stationOriginAllowed(document,location)) {
  message = 'Ouvrez le poste sur l’adresse protégée dédiée.';
  showEntry('');
} else {
  const fragmentCode = takePairFragment(location,history);
  post = localStorage.getItem(postKey);
  session = sessionStorage.getItem(tokenKey);
  idle = createIdleLock({win:window,seconds:idleSeconds(document),onIdle:()=>{
    if (session) lock('Poste verrouillé après inactivité.');
  }});
  watchLayout(window,value=>{layout = value;draw();});
  showEntry('');

  // Redeems a one-time pairing code issued in Gestion (fragment link or manual entry).
  async function redeem(candidate) {
    if (pending || closing.pending() || !online() || !/^[a-f0-9]{64}$/.test(candidate)) return;
    if (session) {await closeBefore(()=>redeem(candidate)); return;}
    const expected = ++generation, previousPost = post;
    pending = true;
    let result;
    try { result = await request('pair',{code:candidate}); }
    catch { result = {ok:false,code:'unavailable'}; }
    finally { pending = false; }
    if (olderResponse(expected) || post !== previousPost || session || closing.pending() || !online() || document.visibilityState === 'hidden') {
      if (!session && post === previousPost && !closing.pending()) {
        message = 'Association non confirmée sur cet appareil. Vérifiez le poste avec le responsable et demandez un nouveau code si nécessaire.';
        if (online() && document.visibilityState !== 'hidden') showPairing();
      }
      return;
    }
    if (result?.ok !== true || typeof result.credential !== 'string' || !/^[a-f0-9]{64}$/.test(result.credential)) {
      message = 'Association indisponible : code expiré ou déjà utilisé. Demandez un nouveau code au responsable.';
      showPairing();
      return;
    }
    post = result.credential;
    localStorage.setItem(postKey,post);
    localStorage.setItem(switchKey,crypto.randomUUID());
    tab = 'restaurant';
    message = 'Poste associé. Choisissez votre profil.';
    await chooseProfileList();
  }
  if (closing.pending()) {clearSession(); void finishClosing();}
  else if (fragmentCode) void redeem(fragmentCode);
  else if (post && session) {
    sessionSeal = crypto.randomUUID();
    idle.arm();
    if (online()) void refresh();
    else showOfflineSession();
  }
  else void chooseProfileList();

  root.addEventListener('submit',event=>{
    if (event.target.id === 'employeeWalkin') {event.preventDefault(); void submitWalkin(event.target); return;}
    if (event.target.id !== 'employeePair') return;
    event.preventDefault();
    const field = event.target.elements.credential;
    const candidate = field.value.trim().toLowerCase();
    field.value = '';
    void redeem(candidate);
  });
  root.addEventListener('input',event=>{
    if (event.target.form?.id !== 'employeeWalkin') return;
    if (event.target.name==='table') walkinTable = event.target.value;
    if (event.target.name==='guests') walkinGuests = event.target.value;
  });
  // V2 : les tables proposées suivent le nombre saisi, une fois la saisie terminée.
  root.addEventListener('change',event=>{if (skin && event.target.form?.id === 'employeeWalkin') draw();});
  root.addEventListener('keydown',event=>{
    const current = event.target.closest('[role="tab"]');
    if (!current || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const keys = TABS.map(([key])=>key);
    const index = keys.indexOf(current.dataset.tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length-1
      : (index + (event.key === 'ArrowRight' ? 1 : keys.length-1)) % keys.length;
    tab = keys[next];
    message = '';
    showOpening();
    root.querySelector(`[role="tab"][data-tab="${tab}"]`)?.focus();
  });
  document.addEventListener('keydown',event=>{
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyV' && session) {
      event.preventDefault();
      lock();
    }
  });
  bindEmployeeUI(root,{
    'pick-profile':el=>{
      const profile = profiles.find(row=>row.id === el.dataset.profileId);
      if (profile?.locked) {
        message = `Le code de ${profile.displayName} est verrouillé après plusieurs erreurs. Le responsable peut le débloquer dans Gestion.`;
        showOpening();
        return;
      }
      message = '';
      startPin(el.dataset.profileId);
    },
    tab:el=>{
      if (!TABS.some(([key])=>key === el.dataset.tab)) return;
      tab = el.dataset.tab;
      message = '';
      showOpening();
      root.querySelector(`[role="tab"][data-tab="${tab}"]`)?.focus();
    },
    theme:()=>{
      theme = applyTheme(document,nextTheme(theme));
      if (theme === 'auto') localStorage.removeItem(themeKey); else localStorage.setItem(themeKey,theme);
      lastMarkup = null;
      if (pad) {
        const button = root.querySelector('[data-rmemp-action="theme"]');
        button?.replaceWith(Object.assign(document.createElement('template'),{innerHTML:skin ? skin.themeButton(theme) : renderSessionTools({online:online(),theme})}).content
          .querySelector('[data-rmemp-action="theme"]'));
      } else if (snapshot) draw(); else if (!session) showOpening();
    },
    lock:()=>lock(),
    refresh:()=>{message = '';void refresh();},
    'reload-profiles':()=>{message = '';void chooseProfileList();},
    'retry-close':()=>void finishClosing(),
    'forget-post':()=>void closeBefore(()=>{
      clearSession();
      localStorage.removeItem(postKey);
      post = null;
      lockedProfile = null;
      message = '';
      showPairing();
    }),
    'switch-user':()=>void switchUser(),
    'open-floor':()=>void openFloor().catch(()=>{message='Plan indisponible.';draw();}),
    'open-tables':()=>void openTables().catch(()=>{message='Nouvel écran des tables indisponible. Utilisez le plan.';draw();}),
    'open-rush':()=>void openRush().catch(()=>{message='Coup de feu indisponible.';draw();}),
    'walkin-table':el=>{walkinTable = el.dataset.table;draw();},
    'walkin-guests':el=>{walkinGuests = el.dataset.guests;draw();},
    'retry-walkin':()=>void reconcileWalkin(),
    'ack-walkin':()=>void acknowledgeWalkin(),
    mode:el=>{
      const next = el.dataset.mode;
      if (!modes.has(next)) return;
      mode = next;
      reassignment = null;
      selected = release = null;
      if (skin) {message = '';if (next !== 'rush') rush?.close();else rushDemand = true;}
      history.replaceState(null,'','#'+mode);
      draw();
      if (mode === 'rush' && !(skin && readServerRights(snapshot?.rights).workPolicy === 1)) void openRush().catch(()=>{message='Coup de feu indisponible.';draw();});
    },
    accompany:el=>void action('accompany',el.dataset.arrivalId),
    'resume-accompany':el=>{if(!resumeReservation(el.dataset.arrivalId))void refresh();},
    install:()=>void action('install',selected),
    'offer-reassignment':()=>void changeTable(),
    'confirm-reassignment':el=>void changeTable(el.dataset.tableId),
    'cancel-reassignment':()=>{reassignment = null;draw();},
    'accompany-cancel':()=>void action('cancel-claim',selected),
    'offer-release':el=>{if(employeeOperationAllowed(readServerRights(snapshot?.rights),'release')){release = el.dataset.id;draw();}},
    'cancel-release':()=>{release = null;draw();},
    release:el=>void action('release',el.dataset.id)
  });
  window.addEventListener('storage',event=>{
    if (event.key !== postKey && event.key !== switchKey) return;
    clearSession();
    lockedProfile = null;
    post = localStorage.getItem(postKey);
    message = 'Poste actualisé. Choisissez un profil.';
    void chooseProfileList();
  });
  // #355: private views are purged while offline; no PIN is checked locally.
  window.addEventListener('offline',()=>{
    if (pad) return;
    generation++;
    clearSnapshot();
    if (session) {
      showOfflineSession();
    } else showOpening();
  });
  window.addEventListener('online',()=>{
    if (closing.pending()) {void finishClosing(); return;}
    if (pad) return;
    message = '';
    void (session ? refresh() : chooseProfileList());
  });
  window.addEventListener('pagehide',()=>{
    generation++;
    pad?.destroy();
    pad = null;
    clearSnapshot();
  });
  window.addEventListener('pageshow',event=>{if (event.persisted) void (closing.pending() ? finishClosing() : session ? refresh() : chooseProfileList());});
  document.addEventListener('visibilitychange',()=>{
    if (document.visibilityState === 'hidden' && session) {
      generation++;
      clearSnapshot();
    } else if (session) void refresh();
  });
  setInterval(()=>{if (document.visibilityState === 'visible') void refresh();},3000);
}
