/* LF-ONBOARDING-01 — rendu des écrans fictifs. Reçoit l'état de lf-learning-sim.mjs, renvoie du HTML échappé. */
import {lfxIcon as icon, esc} from '../live-floor/lf-icons.mjs';
/* Logo officiel (asset/brand), version pour fond sombre : jamais recoloré ni redessiné. */
export const logo = `<img class="lfl-logo" src="${esc(new URL('../../asset/brand/livefloor-horizontal-couleur-fond-sombre.svg', import.meta.url).href)}" alt="LiveFloor" width="125" height="28">`;
import {PROFILES, SLOTS, CASES, roomState, roomName, canWalkin, walkinTables, profileOf, visibleArrivals, visibleTables, tableState, proposals, canReassign} from './lf-learning-sim.mjs';

const btn = (label, act, value = '', cls = '', extra = '') => `<button type="button" class="lfl-b ${cls}" data-sim="${act}" data-v="${esc(value)}"${extra}>${label}</button>`;
const who = a => a.room ? 'Chambre ' + esc(a.room) : esc(a.name);
const STATE = {free: 'Sans client déclaré', booked: 'Réservée', busy: 'Occupée'}, ROOM = {open: 'Ouverte', reserve: 'En réserve', closed: 'Fermée', unknown: 'À vérifier'};
/* Une table avec un dossier garde son état ; sinon la salle décide. */
const look = (s, t) => { const k = tableState(s, t), r = roomState(s, t); return k !== 'free' || r === 'open' ? [k, STATE[k]] : ['off', ROOM[r]]; };
const head = (title, side = '') => `<div class="lfl-sh"><h3>${title}</h3>${side}</div>`;

function profiles() {
  return `<div class="lfl-center">${head('Choisissez votre profil')}<div class="lfl-people">${PROFILES.map(p => btn(`<span class="lfl-ava" aria-hidden="true">${p.name[0]}</span><b>${p.name}</b><small>${p.label}</small>`, 'profile', p.id, 'lfl-person')).join('')}</div></div>`;
}
function pin(s) {
  const n = s.pin.length;
  return `<div class="lfl-center">${head('Bonjour ' + esc(profileOf(s)?.name))}<p class="lfl-dots" role="status" aria-label="${n} chiffre${n > 1 ? 's' : ''} sur 4">${[0, 1, 2, 3].map(i => `<i${i < n ? ' class="on"' : ''}></i>`).join('')}</p>
    <div class="lfl-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(k => btn(k, 'key', k)).join('')}<span></span>${btn('0', 'key', 0)}${btn('Effacer', 'erase', '', 'lfl-q')}</div></div>`;
}
function arrivals(s) {
  const list = visibleArrivals(s);
  return `<section class="lfl-col"><h4>Arrivées</h4>${list.map(a => `<article class="lfl-card${a.fresh ? ' new' : ''}"><div><b>${who(a)}</b><span>${esc(a.time)}, ${a.pax} pers., table ${esc(a.table)}</span>${a.status === 'escorted' ? `<span class="lfl-tag">${a.by === s.actor ? 'Vous l’accompagnez' : esc(PROFILES.find(p => p.id === a.by)?.name || 'Un autre poste') + ' l’accompagne'}</span>` : ''}</div>
    <div class="lfl-row">${btn('Je l’accompagne', 'accompany', a.id, 'p')}${canReassign(s) ? btn('Changer de table', 'change', a.id) : ''}</div></article>`).join('') || '<p class="lfl-none">Tous les clients arrivés sont installés.</p>'}</section>`;
}
function plan(s) {
  return `<section class="lfl-col"><h4>Plan</h4><div class="lfl-plan">${visibleTables(s).map(t => { const [k, label] = look(s, t); return btn(`<b>${t.id}</b><small>${label}</small><small>${t.guest ? t.guest.pax + ' pers.' : t.seats + ' places'}</small>`, 'table', t.id, 'lfl-t ' + k, ` aria-label="Table ${t.id}, ${label.toLowerCase()}, ${t.seats} places"`); }).join('')}</div></section>`;
}
function service(s) {
  const p = profileOf(s);
  const tools = `<div class="lfl-row">${btn('Rangs ' + (s.ranks ? 'activés' : 'désactivés'), 'ranks', '', 'lfl-q')}${btn('Réseau ' + (s.offline ? 'coupé' : 'actif'), 'offline', '', 'lfl-q')}${p ? btn('État des salles ' + (s.stale ? 'non reçu' : 'reçu'), 'stale', '', 'lfl-q') : ''}</div>`;
  return `<div class="lfl-top"><strong>Dîner</strong>${p ? btn(`<span class="lfl-ava s" aria-hidden="true">${p.name[0]}</span>${p.name}`, 'lock', '', 'lfl-who', ' aria-label="Changer d’utilisateur"') : '<span>Responsable</span>'}</div>
    ${p && !s.offline ? `<div class="lfl-row lfl-tabs">${btn('Passage', 'open-walkin')}</div>` : ''}
    <div class="lfl-ex"><span>Réglages de l’exercice</span>${tools}</div>
    ${s.offline ? `<div class="lfl-none big">${icon('triangle-alert')}<b>Hors ligne</b><span>Les vues du service sont masquées et les actions suspendues.</span></div>` : `<div class="lfl-two">${arrivals(s)}${plan(s)}</div>`}`;
}
function accompany(s) {
  const a = s.arrivals.find(x => x.id === s.arrival), list = proposals(s, a);
  return `${head('J’accompagne', btn('Annuler', 'cancel-claim', '', 'lfl-q'))}<p class="lfl-lead"><b>${who(a)}</b>, ${a.pax} pers. à ${esc(a.time)}</p><div class="lfl-list" role="radiogroup" aria-label="Tables proposées">${list.map(t => btn(`<b>Table ${t.id}</b><small>${t.seats} places${t.id === a.table ? ', table prévue' : ''}</small>`, 'choose', t.id, 'lfl-opt', ` role="radio" aria-checked="${s.choice === t.id}"`)).join('')}</div>${btn(`${icon('check')}Installer à la table ${esc(s.choice)}`, 'install', '', 'p big')}`;
}
function tableSheet(s) {
  const t = s.tables.find(x => x.id === s.table), k = tableState(s, t), room = roomState(s, t);
  const body = s.confirm === 'release' ? `<div class="lfl-ask" role="group" aria-label="Confirmation"><b>Les clients de la table ${t.id} sont-ils partis ?</b><p>Vérifiez en salle avant de confirmer.</p><div class="lfl-row">${btn('Confirmer le départ', 'release-yes', '', 'p')}${btn('Annuler', 'release-no')}</div></div>`
    : t.guest ? `<p class="lfl-lead"><b>${esc(t.guest.name)}</b>, ${t.guest.pax} pers., installés à ${esc(t.guest.since)}</p>${btn('Libérer', 'release', '', 'p big')}` : `<p class="lfl-lead">${STATE[k]}, ${t.seats} places.<br>${esc(roomName(s, t))} : ${ROOM[room].toLowerCase()}.</p>${room === 'open' ? '' : '<p class="lfl-lead"><b>Aucune nouvelle installation</b></p>'}`;
  return head('Table ' + t.id, btn('Fermer', 'back', 'service', 'lfl-q')) + body;
}
function change(s) {
  const a = s.arrivals.find(x => x.id === s.arrival);
  return head('Changer de table', btn('Garder la table actuelle', 'back', 'service', 'lfl-q')) + `<p class="lfl-lead"><b>${who(a)}</b>, ${a.pax} pers., table prévue ${esc(a.table)}</p><div class="lfl-plan">${visibleTables(s).map(t => { const k = tableState(s, t), off = look(s, t)[0] === 'off', ok = k === 'free' && !off && t.seats >= a.pax; return btn(`<b>${t.id}</b><small>${ok ? t.seats + ' places' : off ? look(s, t)[1] : k === 'free' ? 'Trop petite' : STATE[k]}</small>`, 'change-yes', t.id, 'lfl-t ' + (ok ? 'free' : 'busy')); }).join('')}</div>`;
}
function walkin(s) {
  const list = walkinTables(s), w = s.walk, here = visibleTables(s).filter(t => t.guest?.id === 'walkin');
  const form = !canWalkin(s) ? '<p class="lfl-none">Aucun formulaire : ce profil n’est pas habilité pour ce service.</p>'
    : !list.length ? '<p class="lfl-none">Aucune table proposée pour un nouveau passage.</p>'
    : `<p class="lfl-lead">Client extérieur, une seule table</p><div class="lfl-list" role="radiogroup" aria-label="Table">${list.map(t => btn(`<b>Table ${t.id}</b><small>${esc(roomName(s, t))}, ${t.seats} places</small>`, 'walk-table', t.id, 'lfl-opt', ` role="radio" aria-checked="${w.table === t.id}"`)).join('')}</div>
    <div class="lfl-field"><span>Couverts</span><div class="lfl-row">${btn('−', 'walk-pax', '-', 'sq', ' aria-label="Retirer un couvert"')}<output aria-live="polite">${w.pax}</output>${btn('+', 'walk-pax', '+', 'sq', ' aria-label="Ajouter un couvert"')}</div></div>${btn('Installer le passage', 'walkin-install', '', 'p big')}`;
  return head('Passage sans réservation', btn('Fermer', 'back', 'service', 'lfl-q')) + form + (here.length ? `<h4>Passages installés</h4>${here.map(t => `<p>Table ${t.id}, ${t.guest.pax} pers.</p>`).join('')}` : '');
}
const cases = s => head('Qui installe ce client ?') + `<div class="lfl-list">${CASES.map(c => `<article class="lfl-card"><div><b>${c.text}</b>${s.cases.includes(c.id) ? `<span class="lfl-tag${c.self ? ' ok' : ''}">${c.self ? 'Serveur habilité' : 'Responsable'}</span>` : ''}</div>${s.cases.includes(c.id) ? '' : `<div class="lfl-row">${btn('Je l’installe', 'case', c.id + ':self', '', ` aria-label="Je l’installe : ${esc(c.text)}"`)}${btn('Responsable', 'case', c.id + ':manager', '', ` aria-label="Responsable : ${esc(c.text)}"`)}</div>`}</article>`).join('')}</div>`;
function slots(s) {
  const b = s.booking;
  return head('Nouvelle réservation') + `<div class="lfl-field"><span>Couverts</span><div class="lfl-row">${btn('−', 'pax', '-', 'sq', ' aria-label="Retirer un couvert"')}<output aria-live="polite">${b.pax}</output>${btn('+', 'pax', '+', 'sq', ' aria-label="Ajouter un couvert"')}</div></div>
    <h4>Créneaux du dîner</h4><div class="lfl-slots">${SLOTS.map(q => { const ok = q.left >= b.pax; return btn(`<b>${q.time}</b><small>${ok ? q.left + ' places' : 'Complet'}</small>`, 'slot', q.time, 'lfl-slot' + (ok ? '' : ' full'), ` aria-pressed="${b.slot === q.time}"`); }).join('')}</div>
    <label class="lfl-field"><span>Chambre</span><input data-in="room-number" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(b.room)}" placeholder="Ex. 204"></label>${btn('Confirmer la réservation', 'book', '', 'p big')}`;
}
function follow(s) {
  return head('Réservations de l’hôtel') + `<div class="lfl-list">${s.arrivals.filter(a => a.room).map(a => { const here = a.status === 'seated', left = a.status === 'left'; return `<article class="lfl-card${a.fresh ? ' new' : ''}"><div><b>${who(a)}</b><span>${esc(a.time)}, ${a.pax} pers.</span><span class="lfl-tag${here || left ? ' ok' : ''}">${left ? 'Repas terminé' : here ? 'Arrivée au restaurant' : 'Arrivée attendue'}</span></div>${a.status !== 'waiting' ? '' : s.confirm === a.id ? `<div class="lfl-ask" role="group" aria-label="Confirmation"><b>Annuler la réservation de ${who(a)} ?</b><div class="lfl-row">${btn('Confirmer l’annulation', 'cancel-booking', '', 'p')}${btn('La garder', 'keep-booking')}</div></div>` : btn('Annuler la réservation', 'ask-cancel', a.id)}</article>`; }).join('')}</div>`;
}
function team(s) {
  return head('Équipe et accès') + `<div class="lfl-list">${s.team.map(p => `<article class="lfl-card${p.fresh ? ' new' : ''}"><div class="lfl-line"><span class="lfl-ava" aria-hidden="true">${esc(p.name[0])}</span><div><b>${esc(p.name)}</b><span>${p.role === 'host' ? 'Accueil Restaurant' : 'Serveur'}</span></div></div></article>`).join('')}</div>${btn('Ajouter un employé', 'open', 'newemployee', 'p big')}`;
}
function newemployee(s) {
  const d = s.draft;
  return head('Ajouter un employé', btn('Annuler', 'back', 'team', 'lfl-q')) + `<label class="lfl-field"><span>Prénom</span><input data-in="draft-name" autocomplete="off" maxlength="40" value="${esc(d.name)}" placeholder="Ex. Sacha"></label>
    <div class="lfl-field"><span>Rôle</span><div class="lfl-row">${[['server', 'Serveur'], ['host', 'Accueil']].map(([k, l]) => btn(l, 'draft-role', k, '', ` aria-pressed="${d.role === k}"`)).join('')}</div></div>
    <label class="lfl-field"><span>Code à 4 chiffres</span><input data-in="draft-pin" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(d.pin)}" placeholder="Fictif"></label>${btn('Créer et définir le code', 'team-save', '', 'p big')}`;
}
function device(s) {
  const st = {none: 'Non associée', code: 'En attente d’association', paired: 'Associée'}[s.device];
  return head('Appareils de service') + `<article class="lfl-card"><div><b>Tablette salle</b><span class="lfl-tag${s.device === 'paired' ? ' ok' : ''}">${st}</span></div>${s.device === 'code' ? '<p class="lfl-code" aria-label="Code fictif">EXEMPLE 7K4M</p><p class="lfl-lead">Utilisable une seule fois.</p>' : ''}${s.device === 'none' ? btn('Générer un code d’association', 'pair', '', 'p') : s.device === 'code' ? btn('Simuler la saisie sur la tablette', 'pair-done', '', 'p') : btn('Révoquer cet appareil', 'revoke')}</article>`;
}
const ranks = s => head('Organisation du service') + `<article class="lfl-card"><div><b>Organisation par rangs</b><span>${s.ranks ? 'Chaque serveur intervient sur son rang.' : 'Les serveurs autorisés travaillent sur tout le service.'}</span></div><button type="button" class="lfl-sw" role="switch" aria-checked="${s.ranks}" data-sim="ranks" data-v="" aria-label="Organisation par rangs"><i></i></button></article>`;
const rooms = s => { const open = s.rooms.filter(r => r.state === 'open').reduce((n, r) => n + r.seats, 0); return head('Salles du service', `<b>${open} places ouvertes</b>`) + `<div class="lfl-list">${s.rooms.map(r => `<article class="lfl-card"><button type="button" class="lfl-line lfl-plain" data-sim="room" data-v="${r.id}" aria-expanded="${s.room === r.id}"><span><b>${r.name}</b><small>${r.seats} places</small></span><span class="lfl-tag${r.state === 'open' ? ' ok' : ''}">${ROOM[r.state]}</span></button>${s.room === r.id ? `<div class="lfl-row">${Object.entries(ROOM).map(([k, l]) => btn(l, 'room-apply', k, '', ` aria-pressed="${r.state === k}"`)).join('')}</div>` : ''}</article>`).join('')}</div>`; };
const closeout = s => head('Service d’hier soir') + (s.closed ? `<div class="lfl-none big">${icon('check')}<b>Journée clôturée</b><span>Ses chiffres sont archivés.</span></div>` : `${s.forgotten.map(f => `<article class="lfl-card"><div><b>Table ${f.table}, ${f.pax} pers.</b><span>${f.done ? 'Départ confirmé' : 'Départ jamais confirmé'}</span></div>${f.done ? '' : s.confirm === f.id ? `<div class="lfl-ask" role="group" aria-label="Confirmation"><b>Ces clients sont-ils partis ?</b><div class="lfl-row">${btn('Oui, ils sont partis', 'forgot-yes', '', 'p')}${btn('Je ne sais pas', 'back', 'closeout')}</div></div>` : btn('Vérifier', 'forgot', f.id)}</article>`).join('')}${btn('Clôturer la journée', 'close-day', '', 'p big')}`);

const SCENES = {walkin, cases, profiles, pin, service, accompany, table: tableSheet, change, slots, follow, team, newemployee, device, ranks, rooms, closeout};
export const scene = (s, name = s.screen) => (SCENES[name] || service)(s);
