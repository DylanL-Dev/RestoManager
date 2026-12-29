// RM-RELEASE-05-SESSIONS — Gestion → Mon établissement → Équipe et accès.
//
// Responsable (fb_admin) uniquement, authentifié par sa session Supabase existante : chaque
// opération passe par le gateway #355 qui revérifie l'identité, l'établissement et le module.
// Le PIN n'existe qu'en mémoire le temps de son envoi ; un code d'association n'est affiché
// que brièvement et n'est jamais stocké.
import {bindEmployeeUI,esc,mountPinPad} from './rm-employee-ui.mjs?v=sess2-lf405-claim1-lf366-policy1';
import {employeeRequest} from './rm-employee-api.mjs?v=sess2';
import {readWorkPolicy,buildWorkPolicyCommand,workPolicyPersisted,renderWorkPolicyChoice,renderWorkProfile} from './rm-employee-work-policy.mjs?v=lf366-policy1';
import {ROLE_LABELS,svg} from './rm-employee-session.mjs?v=sess2-lf405-claim1-lf366-policy1';

const PAIR_SECONDS = 600;
const SHOW_SECONDS = 120;
const HEX = /^#[0-9a-f]{6}$/i;
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
const POST_STATES = {active:['ok','Associé'],pending:['warn','En attente d’association'],expired:['err','Code expiré']};
const walkinIdentifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const walkinRecoveryPhases = new Map([
  ['prepared',{label:'Préparé',receipt:'absent',action:'Annuler avant installation',
    confirm:'Cette demande sera annulée définitivement avant installation.'}],
  ['installed',{label:'Installé',receipt:'confirmed',action:'Acquitter l’installation',
    confirm:'L’installation sera acquittée. Le dossier et sa table resteront en l’état.'}],
  ['cancelled',{label:'Annulé',receipt:'absent',action:'Acquitter l’annulation',
    confirm:'L’annulation sera acquittée.'}]
]);

function readWalkinRecovery(value) {
  if (value?.ok!==true || typeof value.hasMore!=='boolean' || !Array.isArray(value.attempts) || value.attempts.length>20) return null;
  const attempts = value.attempts.map(row=>{
    if (typeof row?.post!=='string' || !walkinIdentifier.test(row.post) || typeof row.command!=='string' ||
        !walkinIdentifier.test(row.command) || !walkinRecoveryPhases.has(row.phase) ||
        typeof row.postLabel!=='string' || !row.postLabel.trim() || [...row.postLabel].length>40 || walkinIdentifier.test(row.postLabel.trim()) ||
        !['absent','confirmed','inconsistent'].includes(row.receipt)) return null;
    return {post:row.post, postLabel:row.postLabel, command:row.command, phase:row.phase, receipt:row.receipt};
  });
  if (attempts.some(row=>!row) || new Set(attempts.map(row=>row.command)).size!==attempts.length) return null;
  return {attempts,hasMore:value.hasMore};
}

function mountWalkinRecovery(host, request) {
  const doc = host.ownerDocument;
  const panel = doc.createElement('details');
  panel.className = 'rmtm-section';
  const heading = doc.createElement('summary');
  heading.textContent = 'Passages à vérifier';
  const status = doc.createElement('p');
  status.className = 'rmtm-help';
  status.setAttribute('role','status');
  const content = doc.createElement('div');
  panel.append(heading,status,content);
  host.append(panel);
  let view = null, confirmation = null, epoch = 0, busy = false;
  const current = expected=>expected===epoch && panel.open && panel.isConnected;
  const actionable = row=>walkinRecoveryPhases.get(row.phase).receipt===row.receipt;
  function render(message = '') {
    status.textContent = message;
    const refresh = '<button class="rmemp-btn ghost" type="button" data-rmemp-action="refresh-walkins">Actualiser les passages</button>';
    if (busy) {content.replaceChildren();return;}
    content.innerHTML = refresh + (view ? `${view.attempts.length ? `<ul class="rmtm-list" role="list">${view.attempts.map(row=>{
      const phase = walkinRecoveryPhases.get(row.phase);
      const receipt = {absent:'Aucun reçu',confirmed:'Reçu confirmé',inconsistent:'Reçu incohérent'}[row.receipt];
      return `<li class="rmtm-card"><div><strong>${esc(row.postLabel)}</strong><p>${phase.label} · ${receipt}</p></div>
        ${actionable(row) && confirmation?.command!==row.command ? `<button class="rmemp-btn" type="button" data-rmemp-action="review-walkin" data-id="${esc(row.command)}">${phase.action}</button>` : ''}
        ${confirmation?.command===row.command ? `<p>${phase.confirm}</p>
        <button class="rmemp-btn p" type="button" data-rmemp-action="confirm-walkin">Confirmer</button>
        <button class="rmemp-btn ghost" type="button" data-rmemp-action="cancel-walkin">Retour</button>` : ''}</li>`;
      }).join('')}</ul>` : '<p>Aucun passage à vérifier.</p>'}${view.hasMore ? '<p>D’autres demandes sont en attente. Actualisez après résolution.</p>' : ''}` : '');
  }
  async function reloadWalkins(selected = null) {
    if (busy) return;
    const expected = ++epoch;
    busy = true;
    view = confirmation = null;
    render('Vérification des passages…');
    const value = readWalkinRecovery(await request('manager-walkin-read'));
    if (!current(expected)) return;
    busy = false;
    view = value;
    if (!view) {render('Vérification des passages indisponible.');return;}
    if (selected) confirmation = view.attempts.find(row=>row.command===selected.command && row.post===selected.post &&
      row.phase===selected.phase && row.receipt===selected.receipt && actionable(row)) ?? null;
    render(selected && !confirmation ? 'La demande a changé. Vérifiez la liste actualisée.' : '');
    if (confirmation) content.querySelector('[data-rmemp-action="confirm-walkin"]')?.focus();
  }
  panel.addEventListener('toggle',()=>{
    if (panel.open) {void reloadWalkins();return;}
    epoch++;
    busy = false;
    view = confirmation = null;
    status.textContent = '';
    content.replaceChildren();
  });
  bindEmployeeUI(content,{
    'refresh-walkins':()=>void reloadWalkins(),
    'review-walkin':el=>{
      const selected = view?.attempts.find(row=>row.command===el.dataset.id && actionable(row));
      if (selected) void reloadWalkins(selected);
    },
    'cancel-walkin':()=>{confirmation = null;render();},
    'confirm-walkin':async()=>{
      if (busy || !confirmation) return;
      const {post,command,phase} = confirmation;
      const expected = ++epoch;
      busy = true;
      view = confirmation = null;
      render('Enregistrement…');
      const result = await request('manager-walkin-resolve',{post,command,phase});
      if (!current(expected)) return;
      busy = false;
      const recheck = reloadWalkins();
      const recheckEpoch = epoch;
      await recheck;
      if (current(recheckEpoch)) status.textContent = result?.ok===true ? 'Demande résolue.'
        : result?.code==='conflict' ? 'La demande a changé ou le reçu est incohérent. Vérifiez la liste.'
        : 'Résultat non confirmé. Vérifiez la liste avant de réessayer.';
    }
  });
  return panel;
}

export function enrollmentStatus(state) {
  const unknown = {canEnroll:false, message:'Association indisponible. Actualisez la gestion puis réessayez.'};
  if (state?.ok !== true) return unknown;
  const newContract = Object.hasOwn(state,'canEnroll') || Object.hasOwn(state,'autonomousEnrollment');
  if (newContract) {
    if (typeof state.canEnroll !== 'boolean' || typeof state.autonomousEnrollment !== 'boolean') return unknown;
    if (state.canEnroll) return {canEnroll:true,message:''};
    return {canEnroll:false,message:state.autonomousEnrollment
      ? 'Association momentanément indisponible. Réessayez un peu plus tard.'
      : 'Aucun appareil supplémentaire ne peut être associé actuellement. Contactez l’assistance.'};
  }
  if (!Number.isSafeInteger(state.available) || state.available < 0) return unknown;
  return {canEnroll:state.available > 0,message:state.available > 0 ? ''
    : 'Aucun appareil supplémentaire ne peut être associé actuellement. Contactez l’assistance.'};
}

export function rankManagement(state) {
  const {day,key,open} = state?.service ?? {};
  const address = serviceSelectionAddress(day,key);
  if (!address || state?.ok === false) return {address:null,ranks:[],message:'Aucun service ouvert. Vérifiez le planning du service.'};
  if (open === false) return {address:null,ranks:[],message:'Ce service est fermé. Choisissez un autre jour ou service.'};
  const source = state?.ranks;
  if (!Array.isArray(source) || source.some(rank=>typeof rank?.id !== 'string'
      || !/^[a-z0-9_-]{1,64}$/i.test(rank.id) || typeof rank.name !== 'string' || !rank.name.trim())
      || new Set(source.map(rank=>rank.id)).size !== source.length) {
    return {address,ranks:[],message:'Impossible de vérifier les rangs du service. Actualisez la gestion.'};
  }
  return {address,ranks:source,message:source.length ? ''
    : 'Aucun rang enregistré pour le ' + (key === 'dinner' ? 'dîner' : 'déjeuner') + ' du ' + day.split('-').reverse().join('/')
      + ' : ouvrez « Rangs du service » dans Live Floor, puis enregistrez les rangs.'};
}

export function serviceSelectionAddress(day,key) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000-') || !['lunch','dinner'].includes(key)) return null;
  const stamp=Date.parse(day+'T12:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === day ? day+':'+key : null;
}
export function selectedServiceMatches(result,address) {
  return result?.ok === true && (address === null ||
    (typeof result.service?.open === 'boolean' && serviceSelectionAddress(result.service.day,result.service.key) === address));
}

/* Lien d'association : le code voyage dans le fragment (#), jamais envoyé au serveur web. */
export function stationPairLink(station, code) {
  try {
    const url = new URL(station);
    const local = ['localhost','127.0.0.1'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.hash || url.search) return null;
    return /^[a-f0-9]{64}$/.test(code) ? url.href + '#pair=' + code : null;
  } catch { return null; }
}

const LEGACY_STATION = 'https://restomanager-employee-qa-dev.onrender.com/employee-station.html';
const NATIVE_STATION = 'https://livefloor-employee-dev.onrender.com/employee-station.html';
/** A pairing credential must never be embedded in an unapproved origin. */
export function approvedStationUrl(value, current, provenance) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.href !== value || url.username || url.password || url.search || url.hash || url.pathname !== '/employee-station.html') return null;
    if (value === NATIVE_STATION && (provenance === undefined || provenance === 'native')) return value;
    if (value === LEGACY_STATION && (provenance === undefined || provenance === 'legacy_auth')) return value;
    const here = new URL(current.href);
    const local = ['localhost','127.0.0.1'].includes(here.hostname);
    if (local && url.origin === here.origin && ['http:','https:'].includes(url.protocol)
        && (provenance === undefined || provenance === 'legacy_auth')) return value;
  } catch {}
  return null;
}
export function pairingStation(result, state, operation, fields, current) {
  if (result?.ok !== true || state?.ok !== true || !['enroll','rotate-post'].includes(operation)) return null;
  const target = operation === 'rotate-post' && Array.isArray(state.posts)
    ? state.posts.find(post=>post.id === fields.id) : null;
  if (operation === 'rotate-post' && !target) return null;
  const expected = operation === 'rotate-post' ? (target.postOrigin ?? 'legacy_auth')
    : (state.autonomousEnrollment === true ? 'native' : 'legacy_auth');
  if (!['legacy_auth','native'].includes(expected)) return null;
  if (Object.hasOwn(result,'postOrigin')) {
    if (result.postOrigin !== expected || !Object.hasOwn(result,'station')) return null;
    return approvedStationUrl(result.station,current,expected);
  }
  // Old gateway: only legacy, never fall back from native or a provenance-aware post.
  if (expected !== 'legacy_auth' || state.autonomousEnrollment === true || target?.postOrigin != null) return null;
  const fallback = approvedStationUrl(state.station,current,'legacy_auth');
  if (Object.hasOwn(result,'station') && result.station !== fallback) return null;
  return fallback;
}

function qrSvg(doc, text) {
  const make = doc.defaultView?.qrcode;
  if (typeof make !== 'function') return null;
  try {
    const code = make(0,'M');
    code.addData(text);
    code.make();
    const size = code.getModuleCount();
    let path = '';
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (code.isDark(r,c)) path += `M${c+4} ${r+4}h1v1h-1z`;
    const box = size + 8;
    return `<svg class="rmtm-qr" viewBox="0 0 ${box} ${box}" role="img" aria-label="QR code d’association du poste" shape-rendering="crispEdges">
      <rect width="${box}" height="${box}" fill="#fff"/><path d="${path}" fill="#0f241e"/></svg>`;
  } catch { return null; }
}

export async function mountEmployeeManagement(establishmentBody,supabase,userId) {
  const request = employeeRequest(location,async () => {
    const {data} = await supabase.auth.getSession();
    return data.session?.user.id === userId ? data.session.access_token : null;
  });
  let first = await request('list');
  // A transient gateway failure must not permanently hide this panel.
  // Retry only the initial read, never a write or an explicit denial.
  if (!first?.ok && first?.code === 'unavailable' && establishmentBody.isConnected) {
    await new Promise(resolve => setTimeout(resolve,300));
    if (!establishmentBody.isConnected) return;
    first = await request('list');
  }
  if (!first?.ok || !establishmentBody.isConnected) return;

  const doc = establishmentBody.ownerDocument;
  const details = doc.createElement('details');
  details.className = 'managementGroup';
  details.id = 'manageEmployees';
  const summary = doc.createElement('summary');
  summary.className = 'managementGroupHead';
  summary.innerHTML = `<span class="managementGroupWords"><strong>Équipe et accès</strong><small>Profils, codes personnels, rangs et appareils</small></span>`;
  const body = doc.createElement('div');
  body.className = 'managementGroupBody rmemp employee-manager rmtm';
  const message = doc.createElement('p');
  message.className = 'rmtm-msg';
  message.setAttribute('role','status');
  message.setAttribute('aria-live','polite');
  const data = doc.createElement('div');
  const pin = doc.createElement('div');
  pin.className = 'rmtm-pin';
  const credential = doc.createElement('div');
  details.append(summary,body);
  body.append(message,credential,data,pin);
  const walkins = mountWalkinRecovery(body,request);
  establishmentBody.append(details);
  const establishment = establishmentBody.closest('#manageEstablishment');
  establishment?.addEventListener('toggle',()=>{
    if (!establishment.open) details.open = false;
  });
  details.addEventListener('toggle',()=>{if (!details.open) walkins.open = false;});
  for (const style of ['ui/tokens.css','ui/employee/rm-employee-ui.css','ui/employee/rm-employee-manager.css?v=sess2']) {
    const href = new URL(style,location.href).href;
    if ([...doc.querySelectorAll('link[rel="stylesheet"]')].some(link=>link.href===href)) continue;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    doc.head.append(link);
  }

  let state = first;
  let workPolicy = null;
  let policyPreviouslyAvailable = false;
  let selectedService = null;
  let pad;
  let busy = false;
  let revision = 0;
  let expiration, countdown;
  let confirming = null;
  let editing = null;
  let expandedProfile = null;
  let adding = false;
  function clearCredential() {
    clearTimeout(expiration);
    clearInterval(countdown);
    credential.replaceChildren();
  }
  function clearPin() {
    pad?.destroy();
    pad = null;
    pin.replaceChildren();
    data.hidden = false;
  }
  const rankOf = id => rankManagement(state).ranks.find(rank=>rank.id === id);
  function profileCard(profile) {
    const rank = rankOf(profile.rank);
    const color = HEX.test(rank?.color ?? '') ? rank.color : '#e9b872';
    const role = profile.role === 'host' ? 'host' : 'server';
    const assignment = rankManagement(state);
    const serviceOpen = Boolean(assignment.address);
    const rankEditable = serviceOpen && assignment.ranks.length > 0 && !(workPolicy?.version===1&&!workPolicy.ranksEnabled) && !(policyPreviouslyAvailable&&!workPolicy);
    const permission=workPolicy?.version===1?workPolicy.profiles.get(profile.id):null;
    const rankless=workPolicy?.version===1&&workPolicy.ranksEnabled===false;
    const chips = [
      `<span class="rmtm-chip ${role === 'host' ? 'info' : ''}">${ROLE_LABELS[role]}</span>`,
      role === 'host' ? '<span class="rmtm-chip">Tout l’établissement</span>'
        : rankless ? `<span class="rmtm-chip ${permission?.workWithoutRank?'ok':'warn'}">${permission?.workWithoutRank?'Tout le service':'Accès au service à définir'}</span>`
        : rank ? `<span class="rmtm-chip"><i style="--rank:${color}" aria-hidden="true"></i>Rang ${esc(rank.name)}</span>`
        : `<span class="rmtm-chip warn">${serviceOpen ? 'Sans rang ce service' : 'Aucun service ouvert'}</span>`,
      permission?.reinforcement ? '<span class="rmtm-chip info">Renfort temporaire</span>' : '',
      profile.active ? `<span class="rmtm-chip ok">${svg('check')}Connecté sur un appareil</span>` : '',
      profile.locked ? `<span class="rmtm-chip err">${svg('lock')}PIN verrouillé</span>` : ''
    ].join('');
    const confirm = confirming?.id === profile.id && confirming.operation === 'revoke-profile';
    const rankOptions = '<option value="">Aucun rang</option>' + assignment.ranks.map(r =>
      `<option value="${esc(r.id)}" ${r.id === profile.rank ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
    return `<li class="employee-manager-row rmtm-card" data-profile="${esc(profile.id)}" data-name="${esc(profile.name)}">
      <div class="rmtm-card-head">
        <span class="rmemp-avatar" style="--rmemp-rank:${role === 'host' ? '#4fd8e8' : color}" aria-hidden="true">${esc(initials(profile.name))}</span>
        <div class="rmtm-card-id"><b>${esc(profile.name)}</b><span class="rmtm-chips">${chips}</span></div>
      </div>
      <details class="rmtm-profile-settings" data-settings="${esc(profile.id)}" ${expandedProfile === profile.id ? 'open' : ''}>
      <summary>Gérer le profil<span class="rmtm-visually-hidden"> de ${esc(profile.name)}</span></summary>
      ${editing === profile.id ? `<form class="rmtm-inline" data-employee-operation="rename-profile" data-id="${esc(profile.id)}">
          <label>Nom <input name="name" value="${esc(profile.name)}" maxlength="40" required></label>
          <button class="rmemp-btn p" type="submit">Renommer</button>
          <button class="rmemp-btn ghost" type="button" data-rmemp-action="cancel-edit">Annuler</button></form>` : ''}
      <div class="rmtm-fields">
        <form class="rmtm-inline" data-employee-operation="set-role" data-id="${esc(profile.id)}">
          <label>Rôle <select name="role">${Object.entries(ROLE_LABELS).map(([key,label])=>
            `<option value="${key}" ${key === role ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
          <button class="rmemp-btn" type="submit">Changer le rôle</button>
        </form>
        ${role === 'server' && !rankless ? `<form class="rmtm-inline" data-employee-operation="assign-rank" data-id="${esc(profile.id)}">
          <label>Rang du service <select name="rank" ${rankEditable ? '' : 'disabled'}>${rankOptions}</select></label>
          <button class="rmemp-btn" type="submit" ${rankEditable ? '' : 'disabled'}>Attribuer</button>
        </form>${assignment.message ? `<p class="rmtm-help">${esc(assignment.message)}</p>` : ''}` : ''}
        ${renderWorkProfile(workPolicy,profile,assignment,selectedService===null)}
      </div>
      <div class="rmtm-actions">
        ${confirm ? `<span class="rmtm-confirm" role="group" aria-label="Confirmer la révocation de ${esc(profile.name)}">
            <span>Révoquer le profil et fermer ses sessions ?</span>
            <button class="rmemp-btn danger" type="button" data-rmemp-action="confirm" data-id="${esc(profile.id)}">Confirmer la révocation</button>
            <button class="rmemp-btn ghost" type="button" data-rmemp-action="cancel-confirm">Annuler</button></span>` : `
        ${profile.locked ? `<button class="rmemp-btn p" type="button" data-rmemp-action="unlock-profile" data-id="${esc(profile.id)}">${svg('lock')}Débloquer le PIN</button>` : ''}
        <button class="rmemp-btn" type="button" data-rmemp-action="edit" data-id="${esc(profile.id)}" aria-label="Renommer ${esc(profile.name)}">Renommer</button>
        <button class="rmemp-btn" type="button" data-rmemp-action="reset-pin" data-id="${esc(profile.id)}">${svg('key')}Réinitialiser le PIN</button>
        <button class="rmemp-btn ghost danger" type="button" data-rmemp-action="revoke-profile" data-id="${esc(profile.id)}">Révoquer le profil</button>`}
      </div></details></li>`;
  }
  function postRow(post) {
    const [tone,label] = POST_STATES[post.state] ?? POST_STATES.pending;
    const confirm = confirming?.id === post.id && ['rotate-post','revoke-post'].includes(confirming.operation);
    return `<li class="employee-manager-row rmtm-post" data-post="${esc(post.id)}">
      <span class="rmtm-post-icon" aria-hidden="true">${svg('monitor')}</span>
      <div class="rmtm-card-id"><b>${esc(post.name)}</b><span class="rmtm-chips"><span class="rmtm-chip ${tone}">${label}</span>
        ${post.session ? `<span class="rmtm-chip ok">${svg('check')}${esc(post.session)} en service</span>` : ''}</span></div>
      <div class="rmtm-actions">${confirm ? `<span class="rmtm-confirm" role="group" aria-label="Confirmer pour ${esc(post.name)}">
          <span>${confirming.operation === 'revoke-post' ? 'Révoquer le poste et fermer sa session ?' : 'Fermer la session et générer un nouveau code d’association ?'}</span>
          <button class="rmemp-btn danger" type="button" data-rmemp-action="confirm" data-id="${esc(post.id)}">Confirmer</button>
          <button class="rmemp-btn ghost" type="button" data-rmemp-action="cancel-confirm">Annuler</button></span>` : `
        <button class="rmemp-btn" type="button" data-rmemp-action="rotate-post" data-id="${esc(post.id)}">${svg('refresh')}Réassocier cet appareil</button>
        <button class="rmemp-btn ghost danger" type="button" data-rmemp-action="revoke-post" data-id="${esc(post.id)}">Révoquer cet appareil</button>`}</div>
    </li>`;
  }
  function render() {
    if (!details.open) return;
    const profiles = state.profiles ?? [];
    const selectionOnly = state?.ok !== true;
    const servers = profiles.filter(p=>p.role !== 'host');
    const [day,key] = (selectedService || serviceSelectionAddress(state.service?.day,state.service?.key)
      || (new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())+':dinner')).split(':');
    const service = serviceSelectionAddress(state.service?.day,state.service?.key) ? `${state.service.key === 'dinner' ? 'Dîner' : 'Déjeuner'} du ${new Date(state.service.day+'T12:00:00Z')
      .toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'})}${state.service.open === false ? ' · fermé' : ''}` : 'Aucun service ouvert';
    const enrollment = enrollmentStatus(state);
    const serviceStation = approvedStationUrl(state.station,location,state.autonomousEnrollment === true ? 'native' : 'legacy_auth');
    const association = enrollment.canEnroll && !serviceStation
      ? {canEnroll:false,message:'Adresse du poste indisponible. Actualisez la gestion puis réessayez.'}
      : enrollment;
    data.innerHTML = `
      <dl class="rmtm-kpi">
        <div><dt>Profils actifs</dt><dd>${profiles.length}</dd></div>
        <div><dt>${workPolicy?.version===1&&workPolicy.ranksEnabled===false?'Serveurs habilités':'Serveurs avec rang'}</dt><dd>${servers.filter(p=>workPolicy?.version===1&&workPolicy.ranksEnabled===false?workPolicy.profiles.get(p.id)?.workWithoutRank:rankOf(p.rank)).length}/${servers.length}</dd></div>
        <div><dt>Appareils associés</dt><dd>${(state.posts ?? []).filter(p=>p.state === 'active').length}</dd></div>
        <div><dt>Service</dt><dd class="rmtm-small">${esc(service)}</dd></div>
      </dl>
      <div class="rmtm-columns"><section class="rmtm-section" aria-labelledby="rmtmTeam"><h3 id="rmtmTeam">${svg('users')}Équipe</h3>
      <p class="rmtm-help">Chaque employé utilise son code personnel à 4 chiffres. Les accès dépendent de son rôle et des autorisations attribuées.</p>
      ${policyPreviouslyAvailable&&!workPolicy?'<p class="rmtm-help" role="status">Les autorisations n’ont pas pu être vérifiées. Actualisez la gestion.</p>':renderWorkPolicyChoice(workPolicy)}
      <form class="rmtm-create" data-employee-operation="select-service">
        <label>${workPolicy?.version===1&&!workPolicy.ranksEnabled?'Jour du service':'Jour des rangs'} <input type="date" name="day" required value="${esc(day)}"></label>
        <label>Service <select name="key"><option value="lunch" ${key === 'lunch' ? 'selected' : ''}>Déjeuner</option><option value="dinner" ${key === 'dinner' ? 'selected' : ''}>Dîner</option></select></label>
        <button class="rmemp-btn" type="submit">${svg('calendar')}${workPolicy?.version===1&&!workPolicy.ranksEnabled?'Afficher le service':'Afficher les rangs'}</button>
        <button class="rmemp-btn ghost" type="submit" name="current" value="1" formnovalidate>Service en cours</button>
      </form>
      ${selectionOnly ? '<p class="rmtm-empty">Gestion non confirmée pour ce service.</p>' : `<details class="rmtm-add" ${adding ? 'open' : ''}><summary>Ajouter un employé</summary>
      <form class="rmtm-create" data-employee-operation="create-profile">
        <label>Nom de l’employé <input name="name" maxlength="40" required autocomplete="off"></label>
        <label>Rôle <select name="role">${Object.entries(ROLE_LABELS).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>
        <button class="rmemp-btn p" type="submit">${svg('key')}Créer et définir le PIN</button>
      </form></details>
      ${profiles.length ? `<ul class="rmtm-list" role="list">${profiles.map(profileCard).join('')}</ul>`
        : '<p class="rmtm-empty">Aucun profil pour le moment.</p>'}`}
      </section>
      <section class="rmtm-section" aria-labelledby="rmtmPosts"><h3 id="rmtmPosts">${svg('monitor')}Appareils de service</h3>
      <p class="rmtm-help">Associez une tablette, un téléphone ou un ordinateur à cet établissement. Sur chaque appareil associé, les employés ouvrent leur propre session avec leur PIN.
        </p>
      ${selectionOnly ? '' : `<form class="rmtm-create" data-employee-operation="enroll" id="rmtmEnroll">
        <label>Nom de l’appareil <input name="name" maxlength="40" required autocomplete="off" placeholder="iPad accueil, Tablette salle Prestige…"></label>
        <button class="rmemp-btn p" type="submit" ${association.canEnroll ? '' : 'disabled'}>${svg('link')}Générer un code d’association</button>
        <button class="rmemp-btn" type="submit" name="here" value="1" ${association.canEnroll ? '' : 'disabled'}>${svg('monitor')}Associer cet appareil</button>
      </form>
      ${association.message ? `<p class="rmtm-help" role="status">${esc(association.message)}</p>` : ''}
      ${(state.posts ?? []).length ? `<ul class="rmtm-list" role="list">${state.posts.map(postRow).join('')}</ul>` : ''}
      ${serviceStation ? `<p class="rmtm-help">${svg('external')}Ouvrir l’espace de service : <a href="${esc(serviceStation)}" target="_blank" rel="noopener noreferrer">${esc(serviceStation)}</a></p>` : ''}`}
      </section></div>`;
  }
  async function reload(expected = revision) {
    const address = selectedService;
    const next = address === null ? await request('list') : await request('list',{address});
    if (expected !== revision || address !== selectedService) return;
    if (!selectedServiceMatches(next,address)) {
      state = {ok:false,profiles:[],posts:[],service:null};
      workPolicy=null;
      data.replaceChildren();
      render();
      message.textContent = address ? 'Service non confirmé. Choisissez un autre jour ou revenez au service en cours.' : 'Gestion des employés indisponible.';
      return;
    }
    const policyResult=await request('work-policy-read',{settings:{}});
    if(expected!==revision||address!==selectedService)return;
    workPolicy=readWorkPolicy(policyResult,next.profiles??[]);
    if(workPolicy)policyPreviouslyAvailable=true;
    state = next;
    render();
  }
  function showCredential(code, name, link) {
    clearCredential();
    const box = doc.createElement('section');
    box.className = 'rmtm-pair';
    box.setAttribute('aria-label','Association du poste '+name);
    const qr = link ? qrSvg(doc,link) : null;
    box.innerHTML = `${qr ? `<div class="rmtm-qr-box">${qr}</div>` : ''}
      <div class="rmtm-pair-text"><h4>Associer « ${esc(name)} »</h4>
      <p>${qr ? 'Scannez ce QR code avec l’appareil, ou ouvrez le lien sur l’appareil.' : 'Ouvrez le lien sur l’appareil, ou saisissez le code sur le poste.'}
      Valable 10 minutes, une seule fois. <span class="rmtm-timer" aria-live="off"></span></p></div>`;
    const text = box.querySelector('.rmtm-pair-text');
    const label = doc.createElement('label');
    label.textContent = 'Code d’association ';
    const field = doc.createElement('input');
    field.readOnly = true;
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.value = code;
    label.append(field);
    const actions = doc.createElement('div');
    actions.className = 'rmtm-actions';
    if (link) {
      const copy = doc.createElement('button');
      copy.type = 'button';
      copy.className = 'rmemp-btn';
      copy.innerHTML = svg('link') + 'Copier le lien';
      copy.addEventListener('click',async()=>{
        try { await navigator.clipboard.writeText(link); message.textContent = 'Lien copié. Ouvrez-le sur l’appareil à associer.'; }
        catch { message.textContent = 'Copie impossible : utilisez le QR code ou le code.'; }
      });
      actions.append(copy);
    }
    const hide = doc.createElement('button');
    hide.type = 'button';
    hide.className = 'rmemp-btn';
    hide.textContent = 'Masquer le code';
    hide.addEventListener('click',clearCredential);
    actions.append(hide);
    text.append(label,actions);
    credential.append(box);
    const until = Date.now() + SHOW_SECONDS*1000;
    const timer = box.querySelector('.rmtm-timer');
    const tick = () => {
      const left = Math.max(0,Math.round((until-Date.now())/1000));
      timer.textContent = `Masqué automatiquement dans ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}.`;
    };
    tick();
    countdown = setInterval(tick,1000);
    expiration = setTimeout(clearCredential,SHOW_SECONDS*1000);
  }
  async function change(operation,fields,{here = false} = {}) {
    if (busy) return {ok:false};
    const expected = revision;
    busy = true;
    message.textContent = '';
    try {
      const result = await request(operation,fields);
      if (revision !== expected) return result;
      if (!result?.ok) {
        message.textContent = result?.code === 'no_station'
          ? 'Aucun appareil supplémentaire ne peut être associé actuellement. Contactez l’assistance.'
          : result?.code === 'pairing_rate_limited' ? 'Association momentanément indisponible. Réessayez un peu plus tard.'
          : 'Enregistrement indisponible. Actualisez la gestion puis réessayez.';
        return result;
      }
      confirming = null;
      editing = null;
      if (['enroll','rotate-post'].includes(operation)) {
        const station = pairingStation(result,state,operation,fields,location);
        const link = station && typeof result.pairCode === 'string' ? stationPairLink(station,result.pairCode) : null;
        if (!link) {
          clearCredential();
          await reload(expected);
          if (revision === expected) message.textContent = 'Adresse ou code d’association non confirmé. Vérifiez la liste des appareils avant de réessayer.';
          return {ok:false,code:'unavailable'};
        }
        const name = fields.name ?? (state.posts ?? []).find(post=>post.id === fields.id)?.name ?? 'Poste';
        if (here && link) {
          // Pair only this browser session; never revoke the manager's other devices.
          message.textContent = 'Association de cet appareil…';
          try {
            await window.RestoBookingDraft?.close();
            const logout = await supabase.auth.signOut({scope:'local'});
            const current = logout?.error ? null : await supabase.auth.getSession();
            if (!logout || logout.error || current?.error || current?.data?.session !== null) {
              message.textContent = 'Déconnexion non confirmée. Reconnectez-vous puis réassociez cet appareil.';
              return {ok:false,code:'unavailable'};
            }
          } catch {
            message.textContent = 'Déconnexion non confirmée. Reconnectez-vous puis réassociez cet appareil.';
            return {ok:false,code:'unavailable'};
          }
          if (revision !== expected || !details.open || doc.visibilityState !== 'visible') return {ok:false,code:'unavailable'};
          location.replace(link);
          return result;
        }
        showCredential(result.pairCode,name,link);
      }
      if (!requiresPad(operation)) await reload(expected);
      if (revision === expected) message.textContent = 'Enregistré.';
      return result;
    } finally { busy = false; }
  }
  async function changeWorkPolicy(operation,fields){
    if(busy)return;
    const command=buildWorkPolicyCommand(operation,fields,{policy:workPolicy,profiles:state.profiles,assignment:rankManagement(state),current:selectedService===null});
    if(!command){message.textContent='Autorisation ou service non confirmé. Actualisez la gestion.';return;}
    const expected=revision;busy=true;message.textContent='';
    try{
      const answer=await request(operation,command);
      if(revision!==expected)return;
      if(answer?.ok!==true){message.textContent='Enregistrement refusé ou indisponible. Actualisez la gestion.';return;}
      await reload(expected);
      if(revision===expected)message.textContent=workPolicyPersisted(operation,command,workPolicy)
        ?'Autorisations enregistrées.':'Enregistrement non confirmé. Actualisez avant de réessayer.';
    }finally{busy=false;}
  }
  function askPin(operation,fields,displayName) {
    clearPin();
    data.hidden = true;
    pad = mountPinPad(pin,{
      profile:{displayName,roleLabel:operation === 'reset-pin' ? 'Nouveau code personnel à 4 chiffres' : 'Code personnel à 4 chiffres'},
      verify:pinValue=>change(operation,{...fields,pin:pinValue}),
      onSuccess:()=>{clearPin();void reload();},
      onCancel:clearPin
    });
  }
  function openFromStation() {
    // Arrival from a station's “Associer avec un compte responsable” link.
    const url = new URL(location.href);
    if (url.searchParams.get('rm-poste') !== 'associer') return;
    url.searchParams.delete('rm-poste');
    history.replaceState(history.state,'',url.pathname + url.search + url.hash);
    if (establishment) establishment.open = true;
    details.open = true;
    setTimeout(()=>{
      const field = details.querySelector('#rmtmEnroll input[name="name"]');
      field?.scrollIntoView({block:'center'});
      field?.focus();
      message.textContent = 'Nommez cet appareil puis choisissez « Associer cet appareil ». Vous serez déconnecté de Gestion sur cet appareil.';
    },350);
  }
  details.addEventListener('toggle',()=>{
    revision++;
    confirming = editing = expandedProfile = null;
    adding = false;
    if (details.open) {
      // Read the current service before exposing any editable fields.
      selectedService = null;
      void reload();
    } else {
      clearCredential();
      clearPin();
      data.replaceChildren();
    }
  });
  doc.addEventListener('visibilitychange',()=>{
    if (doc.visibilityState !== 'visible') clearCredential();
  });
  window.addEventListener('pagehide',()=>{
    revision++;
    clearCredential();
    clearPin();
  });
  data.addEventListener('toggle',event=>{
    const panel = event.target;
    if (!data.contains(panel)) return;
    if (panel.matches('.rmtm-add')) adding = panel.open;
    if (panel.matches('.rmtm-profile-settings')) {
      if (panel.open) {
        expandedProfile = panel.dataset.settings;
        data.querySelectorAll('.rmtm-profile-settings[open]').forEach(other=>{if (other !== panel) other.open = false;});
      } else if (expandedProfile === panel.dataset.settings) expandedProfile = null;
    }
  },true);
  body.addEventListener('submit',event=>{
    const form = event.target.closest('form[data-employee-operation]');
    if (!form) return;
    event.preventDefault();
    const operation = form.dataset.employeeOperation;
    const here = event.submitter?.name === 'here';
    const fields = Object.fromEntries(new FormData(form));
    if (form.dataset.id) fields.id = form.dataset.id;
    if (busy) return;
    if(operation.startsWith('work-policy-')){void changeWorkPolicy(operation,fields);return;}
    if (operation === 'select-service') {
      const current = event.submitter?.name === 'current';
      const address = current ? null : serviceSelectionAddress(fields.day,fields.key);
      if (!current && address === null) { message.textContent = 'Choisissez une date et un service valides.'; return; }
      selectedService = address;
      const expected = ++revision;
      clearCredential(); clearPin(); confirming = editing = expandedProfile = null;
      busy = true;
      for (const control of data.querySelectorAll('button,input,select')) control.disabled = true;
      message.textContent = 'Vérification des rangs du service…';
      void (async()=>{
        try {
          await reload(expected);
          if (revision === expected && state?.ok === true) message.textContent = '';
        } finally { busy = false; }
      })();
      return;
    }
    if (operation === 'enroll') {
      const association = enrollmentStatus(state);
      if (!association.canEnroll) { message.textContent = association.message; return; }
      if (!approvedStationUrl(state.station,location,state.autonomousEnrollment === true ? 'native' : 'legacy_auth')) {
        message.textContent = 'Adresse du poste indisponible. Actualisez la gestion puis réessayez.';
        return;
      }
    }
    if (operation === 'assign-rank') {
      const assignment = rankManagement(state);
      const profile = (state.profiles ?? []).find(row=>row.id === fields.id && row.role !== 'host');
      if (!profile || (workPolicy?.version===1&&!workPolicy.ranksEnabled)||(policyPreviouslyAvailable&&!workPolicy)||!assignment.address || !assignment.ranks.length
          || typeof fields.rank !== 'string'
          || (fields.rank !== '' && !assignment.ranks.some(rank=>rank.id === fields.rank))) {
        message.textContent = assignment.message || 'Le rang sélectionné n’est plus disponible. Actualisez la gestion.';
        return;
      }
      fields.address = assignment.address;
      if (fields.rank === '') fields.rank = null;
    }
    if (requiresPad(operation)) askPin(operation,fields,fields.name);
    else void change(operation,fields,{here});
  });
  bindEmployeeUI(data,{
    'reset-pin':el=>{
      const profile = state.profiles.find(row=>row.id === el.dataset.id);
      if (profile) askPin('reset-pin',{id:profile.id},profile.name);
    },
    'unlock-profile':el=>void change('unlock-profile',{id:el.dataset.id}),
    edit:el=>{editing = el.dataset.id;confirming = null;render();data.querySelector('form[data-employee-operation="rename-profile"] input')?.focus();},
    'cancel-edit':()=>{editing = null;render();},
    'revoke-profile':el=>{confirming = {operation:'revoke-profile',id:el.dataset.id};render();data.querySelector('[data-rmemp-action="confirm"]')?.focus();},
    'rotate-post':el=>{confirming = {operation:'rotate-post',id:el.dataset.id};render();data.querySelector('[data-rmemp-action="confirm"]')?.focus();},
    'revoke-post':el=>{confirming = {operation:'revoke-post',id:el.dataset.id};render();data.querySelector('[data-rmemp-action="confirm"]')?.focus();},
    'cancel-confirm':()=>{confirming = null;render();},
    confirm:el=>{if (confirming?.id === el.dataset.id) void change(confirming.operation,{id:confirming.id});}
  });
  openFromStation();
}

function requiresPad(operation) {
  return operation === 'create-profile' || operation === 'reset-pin';
}
