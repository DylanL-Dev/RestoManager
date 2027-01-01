// Banc d'essai local du Poste de commande (A2/A2R1). Données fictives (cdf-service-fixture.mjs) ;
// les fonctions serveur sont des doublures locales clairement identifiées, utilisées pour
// éprouver l'interface (ticket, attente, « résultat à vérifier », annulation, courses A→B).
// Elles ne prouvent rien du serveur réel.
// Paramètres : ?role=manager|manager-canonical|employee|employee-norank&state=ready|loading|stale|empty
//   &charge=1&theme=dark&mode=ok|verify|fail&delay=ms&hold=1&allergies=1&legacy=1&q=texte
//   &noupdate=1 (la doublure change les données sans prévenir la vue : lecture en avance sur l'écran)
//   &refresh=late (B1R1 : la doublure RÉPOND avec la version sans toucher l'instantané, comme le vrai
//   RestoCommitSharedQuickRelease dont le rafraîchissement est asynchrone ; __bench.applyRefresh() le joue ensuite)
import {rushSnapshot, parisISO} from './cdf-service-fixture.mjs';
import * as release from '../../ui/coupdefeu/cdf-release.mjs?v=lf-cdf-01-a1r3';
const {createReleaseController} = release;
// frameKey exporté depuis B1R2 ; absent d'une version antérieure (rejeu RED) : preuve sans service.
const frameKey = release.frameKey ?? (() => null);
import {mountCommandView} from '../../ui/coupdefeu/cdf-view.mjs';
import {readServerRights} from '../../ui/employee/rm-employee-ui.mjs';

const p = new URLSearchParams(location.search);
const role = p.get('role') ?? 'manager', state = p.get('state') ?? 'ready', mode = p.get('mode') ?? 'ok';
const employee = role.startsWith('employee');
const log = text => { document.getElementById('bench-log').textContent = text; window.__benchLog.push(text); };
window.__benchLog = []; window.__benchCalls = []; window.__benchResults = [];

let snap = rushSnapshot({
  ...(state === 'loading' ? {loaded: false, reservations: [], fresh: false} : {}),
  ...(state === 'stale' ? {fresh: false} : {}),
  ...(state === 'empty' ? {reservations: []} : {}),
  ...(p.get('charge') === '1' ? {charge: {current: 54, limit: 61, blocked: false}} : {})
});

// Salarié : droits normalisés par le vrai readServerRights (format serveur ou ancien format).
function employeePayload(can = {}) {
  if (p.get('legacy') === '1') return {employeeId: 'emp-1', role: 'server', rank: null, scopes: [], defaultScope: null};
  const norank = role === 'employee-norank';
  return {workPolicy: 1, employeeId: 'emp-1', role: 'server', rank: null,
    scopes: norank ? [] : ['all'], defaultScope: norank ? null : 'all',
    can: {accompany: true, install: true, release: true, allergies: p.get('allergies') === '1', ...can}};
}
function withEmployeeRights(base, payload) {
  const rights = readServerRights(payload);
  return {...base, employeeRights: rights,
    scope: rights.defaultScope ? JSON.stringify(['emp-1', 'policy1', base.now.date, 'dinner', rights.defaultScope, null]) : null,
    scopeLabel: rights.defaultScope ? 'Tout le service' : null,
    // Fenêtre du service telle que la station la calcule (service.from / service.to).
    employeeScope: {start: Date.parse(parisISO(base.now.date, base.service.start)), end: Date.parse(parisISO(base.now.date, base.service.end))}};
}
if (employee) {
  // Format station réel : version / table_ids. Les allergies restent dans les données : seule
  // la vue décide de les masquer selon les droits (test non vacu).
  const station = r => { const {editVersion, tableIds, ...rest} = r; return {...rest, version: editVersion, table_ids: tableIds, starts_at: parisISO(r.date, r.time)}; };
  snap = withEmployeeRights({...snap, reservations: snap.reservations.map(station)}, employeePayload());
}

const delay = ms => new Promise(r => setTimeout(r, ms));
// hold=1 : la réponse « serveur » attend window.__benchRelease() (courses déterministes).
const holds = [];
window.__benchRelease = () => { const h = holds.shift(); if (h) h(); return Boolean(h); };
const wait = () => p.get('hold') === '1' ? new Promise(r => holds.push(r)) : delay(Number(p.get('delay') ?? 300));
let version = 0, view;
const pendingRefresh = [];
const mutate = (id, patch) => { snap = {...snap, revision: `rev-${++version + 1}`, reservations: snap.reservations.map(r => r.id === id ? {...r, ...patch} : r)}; };
const win = {
  navigator: window.navigator, matchMedia: window.matchMedia.bind(window), ResizeObserver: window.ResizeObserver,
  setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
  addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
  RestoSupabaseReady: true, ReservationEngine: window.ReservationEngine,
  RestoNotificationContext: {role: 'fb_admin', restaurantId: 'tenant-a', userId: 'user-a'}, RestoExpressSnapshotRestaurantId: 'tenant-a',
  RestoServiceCapabilities: role === 'manager' ? {quick_release: 1} : {},
  // Doublures locales (banc d'essai) : réponse différée, puis instantané « serveur » mis à jour.
  RestoCommitSharedQuickRelease: role === 'manager' ? async ({reservationId, version: v, tableIds, undo}) => {
    window.__benchCalls.push({kind: undo ? 'undo' : 'quick', reservationId, version: v, tableIds});
    await wait();
    // failcode=40001 (B2) : refus serveur CODÉ (certain) ; sans failcode : erreur sans code (incertaine).
    if (mode === 'fail') throw Object.assign(Error('Ce client n’est plus installé sur ces tables. Vérifiez le plan.'), p.get('failcode') ? {code: p.get('failcode')} : {});
    const next = `ver-${undo ? 'undo' : 'rel'}-${++version}`;
    if (p.get('refresh') === 'late') {
      // Réponse serveur AVANT le rafraîchissement de l'instantané (ordre réel de l'hôte).
      pendingRefresh.push({reservationId, status: undo ? 'seated' : 'released', editVersion: next});
      if (mode === 'verify') throw new TypeError('Failed to fetch');
      return next;
    }
    mutate(reservationId, {status: undo ? 'seated' : 'released', editVersion: next});
    if (mode === 'verify') snap = {...snap, fresh: false};
    if (p.get('noupdate') !== '1') view.update();
    return next;
  } : undefined,
  RestoChangeSharedStatus: async (row, status) => {
    window.__benchCalls.push({kind: 'status', reservationId: row.id, status});
    await wait();
    mutate(row.id, {status, editVersion: `ver-can-${++version}`}); if (p.get('noupdate') !== '1') view.update();
  }
};
const session = {bench: true};
const employeeHost = employee ? {read: () => snap, openReservation: () => true} : null;
// B1R2 : preuve de resynchronisation explicite (doublure du contrat B3), aucune par défaut.
let benchProof = null, proofSeq = 0;
const resyncProof = () => benchProof && {...benchProof, scope: snap.scope, session: employee ? undefined : session};
// B1R3 : contrôleur reconstructible (remontage dans la même fenêtre : même objet `win`, donc même
// registre partagé en mémoire par défaut). Enregistre les résultats pour les assertions, sans changer le comportement.
function buildController() {
  const real = createReleaseController(employee ? {win, employee: employeeHost, resyncProof} : {win, read: () => snap, session: () => session, resyncProof});
  return Object.freeze({...real,
    confirm: async ticket => { const r = await real.confirm(ticket); window.__benchResults.push(r); return r; },
    undo: async receipt => { const r = await real.undo(receipt); window.__benchResults.push(r); return r; }});
}
let controller = buildController();
const root = document.getElementById('cdf-root');
if (p.get('theme')) root.dataset.theme = p.get('theme');
// Actions existantes : au raccord B, le gestionnaire délégué d'Express les exécute (phase de bouillonnement).
root.addEventListener('click', e => {
  const b = e.target.closest('button[data-action]');
  if (b && !b.disabled) log(`Transmis au moteur Express existant (raccord B) : ${b.dataset.action}${b.dataset.value ? ' · ' + b.dataset.value : ''}`);
});
const identity = employee ? {name: 'Jules B.', role: 'Salarié', initials: 'JB'} : {name: 'Camille L.', role: 'Responsable', initials: 'CL'};
const mount = () => mountCommandView(root, {
  read: () => snap, controller, employee, win, identity,
  can: employee ? {} : {install: true, walkIn: true, inspect: true},
  nav: [{label: 'Tables', href: '#tables', icon: 'grid'}, {label: 'Live Floor', href: '#floor', icon: 'map'}, {label: 'Coup de feu', href: '#rush', icon: 'zap', current: true}]
});
view = mount();
const home = {userId: win.RestoNotificationContext.userId, scope: snap.scope};
let hidden = null;
if (p.get('q')) { const i = root.querySelector('[data-cdf="q"]'); i.value = p.get('q'); i.dispatchEvent(new Event('input', {bubbles: true})); }
window.__bench = {
  get view() { return view; },
  get controller() { return controller; },
  get snap() { return snap; },
  set snap(v) { snap = v; view.update(); },
  /** Change l'instantané sans prévenir la vue (l'écran affiché devient en retard). */
  silent(v) { snap = v; },
  /** Changement de compte (responsable) ou de périmètre (salarié), tel que l'hôte le verrait. */
  switchAccount() {
    if (employee) snap = {...snap, revision: 'rev-b', scope: JSON.stringify(['emp-2', 'policy1', snap.now.date, 'dinner', 'all', null])};
    else { win.RestoNotificationContext = {...win.RestoNotificationContext, userId: 'user-b'}; snap = {...snap, revision: 'rev-b', scope: JSON.stringify(['tenant-a', 'user-b'])}; }
  },
  /** refresh=late : joue le rafraîchissement asynchrone de l'hôte (nouvel horodatage serveur). */
  applyRefresh({editVersion, status} = {}) {
    const r = pendingRefresh.shift();
    if (r) mutate(r.reservationId, {status: status ?? r.status, editVersion: editVersion ?? r.editVersion});
    snap = {...snap, fresh: true, updatedAt: (snap.updatedAt ?? 0) + 1000};
    view.update();
    return Boolean(r);
  },
  /** Synchronisation serveur + preuve explicite (démarrée maintenant, terminée maintenant). */
  resync() {
    snap = {...snap, fresh: true, updatedAt: (snap.updatedAt ?? 0) + 1000, reservations: [...snap.reservations]};
    const t = performance.now();
    benchProof = {seq: ++proofSeq, startedMono: t, completedMono: t, frame: frameKey(snap),
      tenant: win.RestoNotificationContext.restaurantId, actor: win.RestoNotificationContext.userId};
    view.update();
  },
  /** Horodatage serveur seul, sans preuve (ne doit rien débloquer). */
  touch() { snap = {...snap, fresh: true, updatedAt: (snap.updatedAt ?? 0) + 1000, reservations: [...snap.reservations]}; view.update(); },
  /** B1R3 : retour au compte d'origine (A), nouvel objet de contexte (reconnexion). */
  switchBack() {
    win.RestoNotificationContext = {role: 'fb_admin', restaurantId: 'tenant-a', userId: home.userId};
    snap = {...snap, revision: 'rev-a2', scope: home.scope}; view.update();
  },
  /** B1R3 : démontage puis remontage dans la MÊME fenêtre (nouveau contrôleur, nouvelle vue). */
  remount() { view.destroy(); controller = buildController(); view = mount(); },
  /** B1R3 : projection TRANSITOIRE fraîche sans la ligne (filtrée), puis retour de l'ancienne ligne. */
  hideRow(id) { hidden = snap.reservations.find(r => r.id === id); snap = {...snap, fresh: true, reservations: snap.reservations.filter(r => r.id !== id)}; view.update(); },
  showRow() { if (hidden) snap = {...snap, fresh: true, reservations: [...snap.reservations, hidden]}; hidden = null; view.update(); },
  /** Salarié : nouveaux droits serveur (révocation, etc.), normalisés par readServerRights. */
  setRights(can) { snap = withEmployeeRights(snap, employeePayload(can)); }
};
window.__benchReady = true;
