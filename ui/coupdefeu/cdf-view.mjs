// Coup de feu « Poste de commande » (LF-CDF-01, A2) — vue dédiée.
//
// Présentation seule, au-dessus du modèle A1R3 (cdf-model.mjs) et du contrôleur de départ
// (cdf-release.mjs). Aucune requête, aucune règle métier, aucune écriture automatique.
//  • Les actions existantes (fiche/installation/échange/fusion, passage, table) sont émises
//    en `button[data-action][data-value]` : le gestionnaire délégué d'Express les traite au
//    raccord (B). Ici, la vue ne les exécute pas elle-même.
//  • « Constater le départ » : la confirmation ouvre un ticket A1R3 à l'OUVERTURE, deux
//    gestes, focus initial non dangereux (« Encore à table »), aucune nouvelle tentative.
//  • Salarié : chemin `employee-handoff` = fiche existante du poste (data-action
//    employee-record) tant que le raccord B n'expose pas de libération réelle.
//  • `readOnly` (instantané non frais) désactive toutes les actions, tables libres comprises.
import {buildCommandModel, formatClock, formatDuration, installedLabel} from './cdf-model.mjs?v=lf-cdf-01-a2r2';
import {rowIdentity} from './cdf-release.mjs?v=lfcdf-r1'; // B3a : même URL que les adaptateurs
import {lfxIcon} from '../live-floor/lf-icons.mjs?v=rm05b-lf382';

const ESC = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);
const NBSP = '\u00a0';

// Tracés Lucide (ISC), décoratifs : le sens est toujours porté par un texte.
const P = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  map: '<path d="M14.1 5.55a2 2 0 0 0 1.8 0l3.66-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.56 2.27a2 2 0 0 1-1.78 0l-4.22-2.1a2 2 0 0 0-1.78 0l-3.66 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9l4.56-2.27a2 2 0 0 1 1.78 0z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  timer: '<path d="M10 2h4"/><path d="M12 14l3-3"/><circle cx="12" cy="14" r="8"/>',
  max: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  min: '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  userplus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  bed: '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>',
  walk: '<circle cx="12" cy="5" r="1"/><path d="m9 20 3-6 3 6"/><path d="m6 8 6 2 6-2"/><path d="M12 10v4"/>',
  chair: '<path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3"/><path d="M3 16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M5 18v2"/><path d="M19 18v2"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  checkc: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  locate: '<path d="M2 12h3"/><path d="M19 12h3"/><path d="M12 2v3"/><path d="M12 19v3"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>',
  list: '<path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/>',
  rows: '<rect width="18" height="7" x="3" y="3" rx="1"/><rect width="18" height="7" x="3" y="14" rx="1"/>',
  wifioff: '<path d="M12 20h.01"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/><path d="M5 12.86a10 10 0 0 1 5.17-2.69"/><path d="M19 12.86a10 10 0 0 0-2-1.52"/><path d="M2 8.82a15 15 0 0 1 4.18-2.64"/><path d="M22 8.82a15 15 0 0 0-11.29-3.76"/><path d="m2 2 20 20"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  table: '<path d="M3 9h18"/><path d="M5 9v11"/><path d="M19 9v11"/><path d="M8 5h8"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'
};
const ic = (name, cls = '') => `<svg class="ci${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name]}</svg>`;

// Logo LiveFloor (#448), identique à la maquette validée.
const LOGO = '<svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1141 256"><path fill="#F3F6F1" d="M46 32H78A14 14 0 0 1 92 46V88A76 76 0 0 0 168 164H210A14 14 0 0 1 224 178V210A14 14 0 0 1 210 224H104A72 72 0 0 1 32 152V46A14 14 0 0 1 46 32z"/><circle fill="#3DDC97" cx="168" cy="88" r="56"/><path fill="#F3F6F1" d="M303.55 71.75V170.45L289.6 156.65H373.75V184.25H272.5V71.75ZM382 97.25 397.45 100.25 412.75 97.25V184.25H382ZM397.3 90.2Q389.35 90.2 384.4 86.22Q379.45 82.25 379.45 75.35Q379.45 68.6 384.4 64.55Q389.35 60.5 397.3 60.5Q405.55 60.5 410.43 64.55Q415.3 68.6 415.3 75.35Q415.3 82.25 410.43 86.22Q405.55 90.2 397.3 90.2ZM481.45 169.7 470.95 169.55 500.65 98.6H533.35L493.3 184.25H458.35L418.3 98.6H452.2ZM589.15 186.65Q573.55 186.65 561.33 180.95Q549.1 175.25 542.05 164.97Q535 154.7 535 141.05Q535 127.7 541.75 117.58Q548.5 107.45 560.27 101.75Q572.05 96.05 586.9 96.05Q602.35 96.05 613.23 102.72Q624.1 109.4 630.03 121.55Q635.95 133.7 635.95 150.2H559.75V131.75H618.7L608.65 138.2Q608.05 131.6 605.35 127.03Q602.65 122.45 598.22 120.05Q593.8 117.65 587.65 117.65Q580.9 117.65 576.1 120.35Q571.3 123.05 568.6 127.78Q565.9 132.5 565.9 138.8Q565.9 146.9 569.58 152.53Q573.25 158.15 580.38 161.15Q587.5 164.15 597.85 164.15Q607.3 164.15 616.67 161.68Q626.05 159.2 633.7 154.7V174.2Q624.85 180.2 613.53 183.43Q602.2 186.65 589.15 186.65ZM663.25 117.8H744.85V144.05H663.25ZM747.7 71.75V98H664.3L679.15 83.15V184.25H648.1V71.75ZM758.65 68.75H789.4V184.25H758.65ZM854.2 186.65Q837.7 186.65 825.4 181.03Q813.1 175.4 806.2 165.12Q799.3 154.85 799.3 141.5Q799.3 127.85 806.2 117.65Q813.1 107.45 825.4 101.75Q837.7 96.05 854.2 96.05Q870.55 96.05 882.92 101.75Q895.3 107.45 902.2 117.65Q909.1 127.85 909.1 141.5Q909.1 154.85 902.2 165.12Q895.3 175.4 882.92 181.03Q870.55 186.65 854.2 186.65ZM854.2 164Q861.7 164 867.02 161.3Q872.35 158.6 875.2 153.5Q878.05 148.4 878.05 141.5Q878.05 134.3 875.2 129.28Q872.35 124.25 867.02 121.55Q861.7 118.85 854.2 118.85Q846.7 118.85 841.3 121.55Q835.9 124.25 833.05 129.28Q830.2 134.3 830.2 141.35Q830.2 148.4 833.05 153.5Q835.9 158.6 841.3 161.3Q846.7 164 854.2 164ZM970 186.65Q953.5 186.65 941.2 181.03Q928.9 175.4 922 165.12Q915.1 154.85 915.1 141.5Q915.1 127.85 922 117.65Q928.9 107.45 941.2 101.75Q953.5 96.05 970 96.05Q986.35 96.05 998.72 101.75Q1011.1 107.45 1018 117.65Q1024.9 127.85 1024.9 141.5Q1024.9 154.85 1018 165.12Q1011.1 175.4 998.72 181.03Q986.35 186.65 970 186.65ZM970 164Q977.5 164 982.82 161.3Q988.15 158.6 991 153.5Q993.85 148.4 993.85 141.5Q993.85 134.3 991 129.28Q988.15 124.25 982.82 121.55Q977.5 118.85 970 118.85Q962.5 118.85 957.1 121.55Q951.7 124.25 948.85 129.28Q946 134.3 946 141.35Q946 148.4 948.85 153.5Q951.7 158.6 957.1 161.3Q962.5 164 970 164ZM1030.75 98.6H1061.95L1067.05 129.2V184.25H1036.45V127.4ZM1107.25 97.25V123.35Q1102.75 122.45 1098.77 122.08Q1094.8 121.7 1091.5 121.7Q1084.9 121.7 1079.35 124.33Q1073.8 126.95 1070.42 132.95Q1067.05 138.95 1067.05 149L1061.2 141.8Q1062.4 132.5 1064.8 124.33Q1067.2 116.15 1071.32 109.78Q1075.45 103.4 1081.6 99.72Q1087.75 96.05 1096.6 96.05Q1099.15 96.05 1101.85 96.35Q1104.55 96.65 1107.25 97.25Z"/></svg>';

const parisClock = new Intl.DateTimeFormat('fr-FR', {timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
const clockOf = stamp => Number.isFinite(stamp) ? parisClock.format(stamp) : '';
const tableLabel = tables => tables.length > 1 ? `Tables ${tables.join(' + ')}` : tables.length ? `Table ${tables[0]}` : 'Sans table';
const shortTables = tables => tables.length ? `T${tables.join('+')}` : '';
const plural = (n, one, many) => `${n}${NBSP}${n > 1 ? many : one}`;
const serviceName = s => s?.key === 'lunch' ? 'Déjeuner' : s?.key === 'dinner' ? 'Dîner' : s ? `Service ${formatClock(s.start)}–${formatClock(s.end)}` : 'Hors service';

const MORE = `<span class="more" aria-hidden="true"><svg class="ci" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg></span>`;
const OCC = `<small class="warn occ-note"><svg class="ci" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg> Table encore occupée</small>`;
const LANES = [
  {k: 'now', t: 'À traiter maintenant', ico: 'zap', empty: 'Rien à traiter : aucun client arrivé ni en retard.', sub: 'arrivés et retards'},
  {k: 'soon', t: 'Dans les 15 minutes', ico: 'clock', empty: 'Aucune arrivée dans les 15 prochaines minutes.'},
  {k: 'later', t: 'Plus tard', ico: 'clock', empty: 'Aucune autre arrivée prévue sur ce service.'},
  {k: 'seated', t: 'Installés', ico: 'chair', empty: 'Aucun client enregistré comme installé.'}
];

function relTime(e) {
  if (e.kind === 'arrived') return {c: 'arrived', icon: 'checkc', txt: 'Arrivé'};
  if (e.kind === 'late') return {c: 'late', icon: 'timer', txt: `Retard ${formatDuration(Math.abs(e.minutes))}`};
  if (e.kind === 'imminent') return {c: 'imminent', icon: 'clock', txt: e.minutes === 0 ? 'Maintenant' : `Dans ${formatDuration(e.minutes)}`};
  if (e.kind === 'upcoming') return {c: 'upcoming', icon: 'clock', txt: `Dans ${formatDuration(e.minutes)}`};
  if (e.estimatedEndReached) return {c: 'verify', icon: 'alert', txt: 'Départ à vérifier'};
  return {c: 'seated', icon: 'chair', txt: 'Installé'};
}
function badgesHTML(e, {claims = true} = {}) {
  const out = [];
  if (claims && e.claim === 'own') out.push(`<li class="bd mine">${ic('walk')}Vous accompagnez</li>`);
  if (claims && e.claim === 'other') out.push(`<li class="bd claim">${ic('lock')}Un autre poste accompagne</li>`);
  for (const b of e.badges) {
    const text = b.key === 'allergy' ? `Allergie : ${b.detail}` : b.detail ? `${b.label} : ${b.detail}` : b.label;
    out.push(`<li class="bd" data-mention="${esc(b.key)}" data-tone="${esc(b.tone)}">${lfxIcon(b.icon)}${esc(text)}</li>`);
  }
  return out.length ? `<ul class="badges" aria-label="Informations client">${out.join('')}</ul>` : '';
}
function guestTypeHTML(e) {
  if (e.guestType === 'walkin') return `<span class="gt">${ic('walk')}Passage</span>`;
  if (e.guestType === 'hotel') return `<span class="gt">${ic('bed')}${e.anonymous ? 'Hôtel' : `Ch.${NBSP}${esc(e.row.hotelRoom)}`}</span>`;
  return `<span class="gt">${ic('user')}Extérieur</span>`;
}

/**
 * @param root      élément hôte (Coup de feu). La vue y rend tout, y compris ses dialogues.
 * @param options.read        () => instantané courant (aucune requête)
 * @param options.controller  contrôleur A1R3 (open/confirm/cancel/undo…)
 * @param options.employee    true pour le poste salarié (droits : snapshot.employeeRights)
 * @param options.can         responsable : capacités réelles calculées par l'hôte {install, walkIn, inspect}
 * @param options.identity    {name, role, initials} — affichage seulement
 * @param options.nav         [{label, href, icon, current}] — navigation #448 existante
 * @param options.claimOf     row → 'own'|'other'|null (verdict d'accompagnement de l'hôte)
 * @param options.recordGate  B2R1, salarié : row → {allowed, note} — prédicat LECTURE SEULE de la façade
 *                            (le même que sa garde au geste) ; sans lui, comportement antérieur.
 *
 * Liaison au contexte (A2R1) : toute confirmation ou annulation en cours est liée à une
 * génération de vue, au contexte (scope serveur + droits) et à son dialogue. Après chaque
 * `await`, rien n'est fermé, affiché ni redessiné pour un contexte qui n'est plus le courant
 * (invalidate, destroy, changement de compte, d'établissement, de session ou de droits).
 */
export function mountCommandView(root, {read, controller, employee = false, can = {}, identity = {}, nav = [], claimOf = null, recordGate = null, win = globalThis.window, theme = null, onResync = null, onReload = null} = {}) {
  const doc = root.ownerDocument;
  const state = {query: '', roomId: null, view: 'feed', open: {now: true, soon: true, later: true, seated: true}, slots: new Map(), drawer: false, fs: false};
  let model = null, snapshot = null, departure = null, drawerReturn = null, destroyed = false;
  // gen : génération de la vue, incrémentée à chaque purge (invalidate, destroy, contexte).
  let gen = 0, ctxKey = null, ctxScope = null, identityNow = identity, ls = 'loading';
  const toasts = new Map();
  let resyncBusy = false;
  const defaultClaim = row => row.own_claim ? 'own' : row.claimed ? 'other' : null;
  root.classList.add('cdf');
  if (!root.dataset.theme) root.dataset.theme = theme ?? (win?.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  const rights = () => employee ? (snapshot?.employeeRights ?? {}) : null;
  // Salarié : rang/renfort actif ET droit allergies explicite (droits déjà normalisés par
  // readServerRights, ancien format compris). Responsable : droit réel fourni par l'hôte.
  const allergiesVisible = (snap = snapshot) => {
    if (!employee) return can.allergies !== false;
    const r = snap?.employeeRights;
    return Boolean(r?.defaultScope) && r.canViewAllergies === true;
  };
  const netOnline = () => win?.navigator?.onLine !== false;
  // État unique partagé par la barre, l'en-tête, le bandeau et toutes les actions.
  const liveStateOf = m => m.status === 'loading' ? 'loading' : m.status === 'ready' && !m.readOnly && netOnline() ? 'ok' : 'stale';
  const live = () => ls === 'ok';
  const disabledAttr = () => live() ? '' : ' disabled aria-describedby="cdf-ro"';
  /** B2R1 : verdict de la façade pour une ligne (jamais plus large que ses droits). */
  const gateOf = row => {
    if (!employee || typeof recordGate !== 'function') return null;
    try { const g = recordGate(row); return g && typeof g === 'object' ? {allowed: g.allowed === true, note: g.note || 'Indisponible ici'} : {allowed: false, note: 'Indisponible ici'}; }
    catch { return {allowed: false, note: 'Indisponible ici'}; }
  };
  const canOpenRecord = () => employee ? rights().canAccompany === true || rights().canInstall === true : can.install === true;
  const canWalkIn = () => employee ? rights().canWalkIn === true : can.walkIn === true;
  const canInspect = () => !employee && can.inspect === true;

  root.innerHTML = `
    <a class="skip" href="#cdf-feed">Aller aux arrivées</a>
    <header class="appbar" data-cdf="appbar">
      <span class="logo" role="img" aria-label="LiveFloor">${LOGO}</span>
      <div class="hsearch search" role="search">${ic('search')}<label class="sr" for="cdf-q1">Rechercher un client, une chambre ou une table</label>
        <input id="cdf-q1" data-cdf="q" type="search" placeholder="Client, chambre, table" autocomplete="off"></div>
      <nav class="seg" aria-label="Vues du service">${nav.map(n => `<a href="${esc(n.href)}"${n.current ? ' aria-current="page"' : ''}>${n.icon && P[n.icon] ? ic(n.icon) : ''}${esc(n.label)}</a>`).join('')}</nav>
      <div class="status"><span class="clock num" data-cdf="clock" aria-label="Heure du service"></span>
        <span class="sync" data-cdf="sync" role="status"><span class="dot" aria-hidden="true"></span><span class="txt"></span></span></div>
      <div class="tools">
        <button type="button" class="ib" data-cdf="fs" aria-pressed="false">${ic('max')}<span class="sr">Plein écran</span></button>
        <button type="button" class="ib opt" data-cdf="theme"></button>
        <span class="who-slot" data-cdf="who"></span>
      </div>
    </header>
    <main>
      <section class="cmd" data-cdf="cmd" aria-labelledby="cdf-cmd-title" tabindex="-1"></section>
      <div class="toolbar" data-cdf="toolbar"></div>
      <div data-cdf="banner"></div>
      <div class="layout">
        <div id="cdf-feed" data-cdf="feed" tabindex="-1" aria-label="Arrivées du service"></div>
        <aside class="side" data-cdf="side" aria-label="Tables"></aside>
      </div>
    </main>
    <nav class="thumb" data-cdf="thumb" aria-label="Actions rapides"></nav>
    <dialog class="cdf-drawer" data-cdf="drawer" aria-labelledby="cdf-drawer-title"><div class="dh"><h2 id="cdf-drawer-title">Tables</h2>
      <button type="button" class="btn btn-s btn-sm" data-cdf="drawer-close">${ic('x')}Fermer</button></div><div class="side" data-cdf="drawer-side"></div></dialog>
    <dialog class="cdf-sheet" data-cdf="sheet" aria-labelledby="cdf-sh-title"></dialog>
    <div class="toasts" data-cdf="toasts" aria-live="polite"></div>`;
  const $ = sel => root.querySelector(`[data-cdf="${sel}"]`);
  const sheet = $('sheet'), drawer = $('drawer');
  function renderWho() {
    const i = identityNow;
    $('who').innerHTML = i?.name ? `<div class="who"><span class="sr">Connecté : ${esc(i.name)}, ${esc(i.role ?? '')}</span><span class="av" aria-hidden="true">${esc(i.initials ?? '')}</span><span class="wt" aria-hidden="true"><b>${esc(i.name)}</b><small>${esc(i.role ?? '')}</small></span></div>` : '';
  }
  renderWho();

  // Hauteur de la barre (positions collantes).
  const appbar = $('appbar');
  // B3bR3 : hauteur RÉELLE de la barre d'outils quand elle est collante (0 sinon) : rien ne se colle dessous.
  const toolbarEl = $('toolbar');
  const measure = () => {
    root.style.setProperty('--ab', `${appbar.offsetHeight}px`);
    const sticky = toolbarEl && win?.getComputedStyle?.(toolbarEl)?.position === 'sticky';
    root.style.setProperty('--tb', `${sticky ? toolbarEl.offsetHeight : 0}px`);
    // RACCORD : hauteur de l'alerte collante « À vérifier » (0 sinon) : titres de sections, en-têtes et colonne
    // latérale se collent DESSOUS, et le focus clavier ne s'y cache pas (scroll-margin).
    const wrap = $('banner'), warn = wrap?.querySelector?.('[data-cdf="resync-banner"]');
    const wsticky = warn && win?.getComputedStyle?.(wrap)?.position === 'sticky';
    root.style.setProperty('--wb', `${wsticky ? wrap.offsetHeight : 0}px`);
  };
  const ro = typeof win?.ResizeObserver === 'function' ? new win.ResizeObserver(measure) : null;
  ro?.observe(appbar); if (toolbarEl) ro?.observe(toolbarEl); if ($('banner')) ro?.observe($('banner')); measure();
  win?.addEventListener?.('resize', measure);
  // RACCORD (Emma P1) : un élément atteint au clavier ne reste jamais caché sous la pile collante (barre, outils,
  // alerte). Cas non couvert par scroll-margin : en-tête collant poussé par la fin de sa section (le navigateur le
  // juge visible et ne défile pas). Défilement immédiat du strict écart, sans minuterie ni animation.
  const stackBottom = () => Math.max(0, ...[appbar, toolbarEl, $('banner')].filter(el => el && /^(?:sticky|fixed)$/.test(win?.getComputedStyle?.(el)?.position || ''))
    .map(el => el.getBoundingClientRect().bottom));
  const onFocusIn = e => {
    const t = e.target;
    if (!t?.getBoundingClientRect || t.closest?.('[data-cdf="appbar"],[data-cdf="toolbar"],[data-cdf="banner"],[role="dialog"]')) return;
    const gap = stackBottom() - t.getBoundingClientRect().top;
    if (gap <= 1) return;
    const scroller = root.scrollHeight > root.clientHeight && /auto|scroll/.test(win?.getComputedStyle?.(root)?.overflowY || '') ? root : win;
    scroller.scrollBy?.({top: -(gap + 8), behavior: 'instant'});
  };
  root.addEventListener('focusin', onFocusIn);

  // ---------- Rendu ----------
  function focusKey() { return doc.activeElement?.closest?.('[data-key]')?.dataset.key ?? null; }
  function restoreFocus(key) {
    if (!key || root.contains(doc.activeElement) && doc.activeElement !== doc.body && doc.activeElement.isConnected) return;
    root.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({preventScroll: true});
  }

  /** Contexte d'autorité affiché : scope serveur (compte, établissement, session) + droits. */
  function contextOf(snap) {
    if (!snap?.loaded || typeof snap.scope !== 'string' || !snap.scope) return null;
    const r = employee ? (snap.employeeRights ?? {}) : null;
    return {scope: JSON.stringify([snap.scope ?? null]), rights: employee ? JSON.stringify([r.employeeId ?? null, r.defaultScope ?? null,
      r.canRelease === true, r.canAccompany === true, r.canInstall === true, r.canWalkIn === true, r.canViewAllergies === true]) : ''};
  }
  const keyOf = snap => { const c = contextOf(snap); return c ? JSON.stringify([c.scope, c.rights]) : null; };
  /**
   * Le contexte lu MAINTENANT est-il celui qui est affiché ? (scope non vide, même compte,
   * établissement, session et mêmes droits). Relu avant toute action et après chaque await.
   */
  const shownContextCurrent = () => { const k = keyOf(read()); return k !== null && k === ctxKey; };
  /** Purge tout ce qui est lié au contexte précédent. Irréversible pour les tickets et reçus. */
  function purge({clearIdentity = true, nextIdentity = null} = {}) {
    gen++;
    controller.invalidate();
    closeDeparture({force: true, restoreFocus: false});
    closeDrawer({restoreFocus: false});
    for (const id of [...toasts.keys()]) dismiss(id);
    state.query = ''; state.roomId = null; syncInputs();
    if (clearIdentity) { identityNow = nextIdentity; renderWho(); }
  }

  function update() {
    if (destroyed) return;
    snapshot = read();
    const ctx = contextOf(snapshot);
    const next = keyOf(snapshot);
    if (ctxKey !== null && next !== ctxKey) {
      // Changement de compte/établissement/session (scope) ou de droits : purge immédiate.
      const scopeChanged = !ctx || ctx.scope !== ctxScope;
      const hadFocus = root.contains(doc.activeElement);
      purge({clearIdentity: scopeChanged});
      if (hadFocus && !root.contains(doc.activeElement)) $('feed').focus({preventScroll: true});
    }
    ctxKey = next; ctxScope = ctx?.scope ?? null;
    // B2R2 : projection non liée (session, périmètre, preuve) : écran verrouillé, AUCUNE donnée affichée.
    if (employee && snapshot?.locked) { renderLocked(snapshot.locked); return; }
    if (lockedShown) { lockedShown = false; renderWho(); root.querySelector('#cdf-q1').disabled = false; }
    model = buildCommandModel(snapshot, {query: state.query, roomId: state.roomId, allergiesVisible: allergiesVisible(),
      claimOf: claimOf ?? defaultClaim});
    ls = liveStateOf(model);
    occupiedTables = new Set((snapshot?.reservations ?? []).filter(r => r.status === 'seated').flatMap(r => r.tables ?? []));
    const key = focusKey();
    renderStatus(); renderCmd(); renderToolbar(); renderBanner(); renderFeed(); renderSide(); renderThumb();
    refreshDeparture(); refreshToasts(); refreshScrollHints();
    restoreFocus(key);
  }

  const LOCKED = Object.freeze({
    scope: ['Périmètre non attribué', 'Aucun rang ni renfort actif ne vous est attribué pour ce service. Demandez à un responsable de vous en attribuer un ; votre code reste valable.'],
    session: ['Session fermée', 'Votre session n’est plus ouverte sur ce poste. Saisissez à nouveau votre code pour continuer.'],
    sync: ['Actualisation nécessaire', 'Le plan affiché n’est pas confirmé pour votre session. Aucune information n’est montrée avant une nouvelle synchronisation.']
  });
  let lockedShown = false;
  /** Écran verrouillé : ni client, ni chambre, ni table, ni identité, ni compteur, ni action. */
  function renderLocked(reason) {
    const [title, text] = LOCKED[reason] ?? LOCKED.sync;
    if (!lockedShown) { closeDeparture({force: true, restoreFocus: false}); closeDrawer({restoreFocus: false}); for (const id of [...toasts.keys()]) dismiss(id); }
    lockedShown = true;
    model = buildCommandModel(null, {}); ls = 'loading'; occupiedTables = new Set();
    $('clock').textContent = '';
    const sync = $('sync'); sync.dataset.s = 'locked'; sync.querySelector('.txt').textContent = 'Verrouillé';
    $('who').innerHTML = '';
    const q = root.querySelector('#cdf-q1'); q.value = ''; q.disabled = true; state.query = ''; state.roomId = null;
    $('cmd').removeAttribute('aria-busy');
    $('cmd').innerHTML = `<h1 id="cdf-cmd-title"><span class="big">Coup de feu</span></h1>
      <div class="locked" role="status" data-cdf-locked="${esc(reason)}">${ic('lock')}<div><b>${esc(title)}</b><p>${esc(text)}</p></div></div>`;
    for (const k of ['toolbar', 'banner', 'feed', 'side', 'thumb', 'drawer-side']) $(k).innerHTML = '';
  }
  function renderStatus() {
    $('clock').textContent = formatClock(snapshot?.now?.time);
    const sync = $('sync'), at = clockOf(model.updatedAt);
    const s = ls;
    sync.dataset.s = s;
    sync.querySelector('.txt').innerHTML = s === 'loading' ? 'Chargement<span class="long">…</span>'
      : s === 'stale' ? `Hors ligne<span class="long"> · données de</span><span class="short"> ·</span> <span class="num">${esc(at)}</span>`
      : `À jour<span class="long"> ·</span> <span class="num">${esc(at)}</span>`;
    const dark = root.dataset.theme === 'dark';
    $('theme').innerHTML = `${ic(dark ? 'sun' : 'moon')}<span class="sr">Passer en thème ${dark ? 'clair' : 'sombre'}</span>`;
    const fs = $('fs'); fs.setAttribute('aria-pressed', String(state.fs));
    fs.innerHTML = `${ic(state.fs ? 'min' : 'max')}<span class="sr">${state.fs ? 'Quitter le plein écran' : 'Plein écran'}</span>`;
    root.dataset.fs = String(state.fs);
  }

  const tableBusy = e => e.kind !== 'seated' && e.row.tables.some(n => occupiedTables.has(n));
  function recordButton(e, big) {
    // Table prévue encore occupée : jamais « Installer » ; la fiche existante propose les
    // alternatives (échange, fusion, autre table) selon le moteur. Rien n'est forcé ici.
    const occupied = tableBusy(e);
    const cls = big ? (occupied ? 'btn btn-o' : 'btn btn-w')
      : `btn ${!occupied && (['arrived', 'late', 'imminent'].includes(e.kind) || e.claim === 'own') ? 'btn-p' : 'btn-s'} btn-sm`;
    if (occupied && !employee)
      return `<button type="button" class="${cls}" data-action="select" data-value="${esc(e.id)}" data-key="rec:${esc(e.id)}"${disabledAttr()}>${ic('list')}Fiche et alternatives<span class="sr"> — table encore occupée</span></button>`;
    if (employee) return `<button type="button" class="${cls}" data-action="employee-record" data-value="${esc(e.id)}" data-key="rec:${esc(e.id)}"${disabledAttr()}>${ic('chair')}Ouvrir la fiche</button>`;
    return `<button type="button" class="${cls}" data-action="select" data-value="${esc(e.id)}" data-key="rec:${esc(e.id)}"${disabledAttr()}>${ic('chair')}Installer${e.row.tables.length ? ` · ${esc(shortTables(e.row.tables))}` : ''}</button>`;
  }
  function departureButton(e, {small = true, label = 'Constater le départ'} = {}) {
    const a = controller.availability(e.id);
    if (!a.allowed) {
      if (a.reason === 'scope') return `<span class="lock-note">${ic('lock')}${esc(a.message)}</span>`;
      // B1R2 : écriture connue ou incertaine, projection pas encore arrivée : aucun second départ.
      // B2R1 : trois états distincts — réponse attendue (aucun ACK), ACK réel sans projection, résultat inconnu.
      if (a.reason === 'inflight' || a.reason === 'pending') return `<span class="lock-note" data-cdf-inflight="${esc(e.id)}">${ic('clock')}Départ en cours…</span>`;
      if (a.reason === 'settling') return `<span class="lock-note" data-cdf-settling="${esc(e.id)}">${ic('clock')}Départ enregistré — actualisation du plan…</span>`;
      if (a.reason === 'resync') return `<span class="lock-note" data-cdf-resync-row="${esc(e.id)}">${ic('alert')}À vérifier — en attente de synchronisation</span>`;
      if (a.reason === 'offline') return `<button type="button" class="btn btn-warn${small ? ' btn-sm' : ''}" disabled aria-describedby="cdf-ro">${ic('out')}${label}</button>`;
      return '';
    }
    if (!live()) return `<button type="button" class="btn btn-warn${small ? ' btn-sm' : ''}" disabled aria-describedby="cdf-ro">${ic('out')}${label}</button>`;
    if (a.path === 'employee-handoff') {
      const g = gateOf(e.row);
      if (g && !g.allowed) return `<span class="lock-note" data-cdf-gate="${esc(e.id)}">${ic('lock')}${esc(g.note)}</span>`;
    }
    if (a.path === 'employee-handoff')
      return `<button type="button" class="btn btn-warn${small ? ' btn-sm' : ''}" data-action="employee-record" data-value="${esc(e.id)}" data-key="dep:${esc(e.id)}">${ic('out')}${label}</button>`;
    return `<button type="button" class="btn btn-warn${small ? ' btn-sm' : ''}" data-cdf-depart="${esc(e.id)}" data-key="dep:${esc(e.id)}">${ic('out')}${label}</button>`;
  }
  function actionsHTML(e, big = false) {
    if (e.kind === 'seated') return departureButton(e, {small: !big});
    if (e.claim === 'other') return `<span class="lock-note">${ic('lock')}Un autre poste accompagne. Installation bloquée ici.</span>`;
    if (!canOpenRecord()) return `<span class="lock-note">${ic('lock')}Consultation seule</span>`;
    const g = gateOf(e.row);
    if (g && !g.allowed) return `<span class="lock-note" data-cdf-gate="${esc(e.id)}">${ic('lock')}${esc(g.note)}</span>`;
    return recordButton(e, big);
  }

  function renderCmd() {
    const el = $('cmd');
    const title = `<h1 id="cdf-cmd-title"><span class="big">Coup de feu</span><span>${esc(serviceName(model.service))} · <span class="num">${esc(formatClock(snapshot?.now?.time))}</span></span>${
      ls !== 'loading' ? `<span class="live" data-s="${ls}">${ls === 'ok' ? 'en direct' : `${netOnline() ? '' : 'hors ligne · '}données de ${esc(clockOf(model.updatedAt))}`}</span>` : ''}${
      employee && snapshot?.scopeLabel ? `<span>· ${esc(snapshot.scopeLabel)}</span>` : ''}</h1>`;
    if (model.status === 'loading') {
      el.setAttribute('aria-busy', 'true');
      el.innerHTML = `${title}<div class="next" aria-hidden="true"><div class="sk" style="height:30px;width:70px"></div><div class="sk" style="height:18px;width:60%"></div></div>
        <div class="kpis" aria-hidden="true">${'<div class="kpi"><div class="sk" style="height:22px;width:40px"></div></div>'.repeat(6)}</div>`;
      return;
    }
    el.removeAttribute('aria-busy');
    const n = model.next, c = model.counters;
    let next;
    if (!n) {
      next = `<div class="next"><div class="lbl">${ic('checkc')}À traiter</div><p class="empty">${model.searching ? 'Aucune arrivée à traiter dans cette recherche.' : 'Aucune arrivée à traiter pour le moment.'}</p>${
        !model.searching && canWalkIn() ? `<div class="acts"><button type="button" class="btn btn-w" data-action="passage" data-key="passage-next"${disabledAttr()}>${ic('userplus')}Passage</button></div>` : ''}</div>`;
    } else {
      const rt = relTime(n);
      next = `<div class="next" role="group" aria-label="Prochaine action">
        <div class="lbl">${ic('zap')}${n.claim === 'own' ? 'En cours' : 'Prochaine action'} · <span>${esc(rt.txt)}</span>${ls !== 'ok' ? ' · lecture seule' : ''}</div>
        <span class="t num">${esc(formatClock(n.row.time))}</span>
        <span class="who2">${esc(n.label)} · <span class="num">${n.row.guests}${NBSP}pers.</span></span>
        <span class="meta">${esc(tableLabel(n.row.tables))} · ${n.guestType === 'hotel' ? 'Hôtel' : n.guestType === 'walkin' ? 'Passage' : 'Extérieur'}${tableBusy(n) ? ` · <span class="occ">${ic('alert')}Table encore occupée</span>` : ''}</span>
        ${badgesHTML(n)}
        <div class="acts">${actionsHTML(n, true)}</div></div>`;
    }
    const charge = model.charge;
    el.innerHTML = `${title}${next}
      <div class="hscroll" data-scroll="kpis" data-more="false"><div class="kpis" role="group" aria-label="Indicateurs du service">
        <button type="button" class="kpi" data-tone="late" data-cdf-jump="now"><b class="num">${c.now}</b><span>à traiter · ${c.nowCovers}${NBSP}couv.</span></button>
        <button type="button" class="kpi" data-tone="late" data-cdf-jump="now"><b class="num">${c.late}</b><span>${ic('timer')}en retard</span></button>
        <button type="button" class="kpi" data-cdf-jump="soon"><b class="num">${c.soonCovers}</b><span>couv. sous 15${NBSP}min</span></button>
        <button type="button" class="kpi" data-cdf-jump="seated"><b class="num">${c.seatedCovers}</b><span>couv. installés</span></button>
        <button type="button" class="kpi" data-tone="verify" data-cdf-jump="verify"><b class="num">${c.verify}</b><span>${ic('alert')}départs à vérifier</span></button>
        <div class="kpi"><b class="num">${c.totalCovers}</b><span>${employee ? 'couv. de mon périmètre' : 'couv. au service'}</span></div>
        ${charge ? `<div class="kpi load"${charge.over ? ' data-over' : ''}><span>Charge actuelle</span><span class="bar" role="img" aria-label="${charge.current} couverts pour un seuil de ${charge.limit}"><i style="width:${Math.min(100, Math.round(charge.current / charge.limit * 100))}%"></i></span><b class="num" style="font-size:15px">${charge.current} / ${charge.limit}${NBSP}couv.${charge.over ? ' · seuil dépassé' : ''}</b></div>` : ''}
        ${c.scopeLabel ? `<p class="scope-note">${esc(c.scopeLabel)}</p>` : ''}
      </div>${MORE}</div>`;
  }

  function renderToolbar() {
    const tb = $('toolbar');
    const rooms = model.rooms ?? [];
    const keepInput = tb.querySelector('[data-cdf="q2"]');
    const tabs = `<div class="hscroll" data-scroll="tabs" data-more="false"><div class="tabs" role="group" aria-label="Salle">${[{id: null, name: 'Toutes', now: model.rooms.reduce((s, r) => s + r.now, 0)}, ...rooms].map(r =>
      `<button type="button" class="tab" aria-pressed="${state.roomId === r.id}" data-cdf-room="${esc(r.id ?? '')}" data-key="room:${esc(r.id ?? 'all')}">${esc(r.name)}${r.now ? ` <span class="c">· ${r.now} à traiter</span>` : ''}</button>`).join('')}</div>${MORE}</div>`;
    const scope = employee && snapshot?.scopeLabel ? `<span class="chip">${ic('lock')}${esc(snapshot.scopeLabel)}</span>` : '';
    const service = `<span class="chip">${ic('clock')}${esc(serviceName(model.service))}</span>`;
    const verify = model.counters.verify;
    const rest = `${tabs}${service}${scope}<span class="tb-spacer"></span>
      <button type="button" class="btn btn-warn btn-sm drawerbtn" data-cdf="drawer-open" data-key="drawer-open" aria-haspopup="dialog">${ic('table')}Tables${verify ? ` · ${verify} à vérifier` : ''}</button>
      <div class="viewsw" role="group" aria-label="Affichage">
        <button type="button" aria-pressed="${state.view === 'feed'}" data-cdf-view="feed" data-key="view:feed">${ic('rows')}<span>Fil</span></button>
        <button type="button" aria-pressed="${state.view === 'compact'}" data-cdf-view="compact" data-key="view:compact">${ic('list')}<span>Compact</span></button></div>`;
    if (keepInput) {
      tb.querySelectorAll(':scope > :not(.tsearch)').forEach(n => n.remove());
      tb.insertAdjacentHTML('beforeend', rest);
    } else {
      tb.innerHTML = `<div class="tsearch search" role="search">${ic('search')}<label class="sr" for="cdf-q2">Rechercher un client, une chambre ou une table</label><input id="cdf-q2" data-cdf="q2" type="search" placeholder="Client, chambre, table" autocomplete="off"></div>${rest}`;
    }
  }

  function renderBanner() {
    const b = $('banner');
    // B1R2 : explication persistante, indépendante des messages fermables, tant que la preuve manque.
    const waiting = typeof controller.awaitingSync === 'function' && controller.awaitingSync()
      ? `<div class="banner info" role="status" aria-live="polite" data-cdf="resync-banner">${ic('alert')}<div><b>Résultat à vérifier — en attente de synchronisation.</b><p>Le dernier départ n’a pas pu être confirmé. Aucune nouvelle libération n’est possible avant la synchronisation du plan ; contrôlez la table sur place.</p>${typeof onResync === 'function' ? `<button type="button" class="btn" data-cdf="resync"${resyncBusy ? ' disabled aria-busy="true"' : ''}>${resyncBusy ? 'Synchronisation…' : 'Synchroniser le plan'}</button>`
        : typeof onReload === 'function' ? `<p>Après contrôle, rechargez le plan : il sera relu depuis le serveur.</p><button type="button" class="btn" data-cdf="reload">Recharger le plan</button>` : ''}</div></div>` : '';
    renderBannerBase(b);
    // B3bR2 : départs refusés faute de session prouvable : une seule explication, pas une par table.
    const blocked = typeof controller.blockReason === 'function' ? controller.blockReason() : null;
    if (blocked && ls !== 'stale')
      b.insertAdjacentHTML('afterbegin', `<div class="banner info" role="status" data-cdf="session-banner" data-reason="${blocked}">${ic('lock')}<div><b>${blocked === 'bridge' ? 'Départs non raccordés.' : 'Session non vérifiable.'}</b><p>${esc(controller.messages[blocked])}</p></div></div>`);
    if (waiting) b.insertAdjacentHTML('afterbegin', waiting);
    measure();
  }
  function renderBannerBase(b) {
    if (ls === 'stale') {
      b.innerHTML = `<div class="banner err" role="alert">${ic('wifioff')}<div><b>${netOnline() ? 'Synchronisation interrompue' : 'Connexion perdue · synchronisation interrompue'}${model.updatedAt ? ` depuis ${esc(clockOf(model.updatedAt))}` : ''}.</b><p id="cdf-ro">Les informations affichées peuvent être dépassées. Toutes les actions sont indisponibles jusqu’au retour de la synchronisation.</p></div></div>`;
    } else if (employee && snapshot?.loaded && !rights()?.defaultScope) {
      b.innerHTML = `<div class="banner info" role="note">${ic('info')}<div><b>Aucun rang ni renfort actif.</b><p id="cdf-ro">Attendez qu’un responsable vous attribue un rang ou un renfort. Votre code reste valable.</p></div></div>`;
    } else b.innerHTML = '<span id="cdf-ro" hidden>Action indisponible.</span>';
  }

  function rowHTML(e) {
    const rt = relTime(e);
    const seated = e.kind === 'seated';
    // Installé : heure réelle (seatedAt), datée si autre jour Paris ; absente = heure de résa annoncée comme telle.
    const inst = seated ? installedLabel(e.row, snapshot?.now) : null;
    const hh = seated && inst ? inst.time : formatClock(e.row.time);
    const tsub = seated ? (inst ? inst.short : 'résa') : e.kind === 'arrived' ? 'prévu' : '';
    const when = seated ? (inst ? inst.text : `Réservé à ${formatClock(e.row.time)}, heure d’installation inconnue`) : hh;
    // Table encore occupée : avertissement ajouté, la salle reste affichée.
    const tableNote = seated ? `<small${e.estimatedEndReached ? ' class="warn"' : ''}>${esc(e.endLabel ?? '')}</small>`
      : `<small>${esc(roomName(e.roomId))}</small>${tableBusy(e) ? OCC : ''}`;
    return `<article class="row" data-c="${rt.c}" data-id="${esc(e.id)}"${e.claim === 'own' ? ' data-mine' : ''} aria-label="${esc(when)}, ${esc(e.label)}, ${e.row.guests} personnes, ${esc(rt.txt)}">
      <div class="time"><span class="hh">${esc(hh)}</span>${tsub ? `<small class="tsub">${esc(tsub)}</small>` : ''}</div>
      <div class="rwho"><span class="nm${e.anonymous ? ' anon' : ''}">${esc(e.label)}</span>${guestTypeHTML(e)}</div>
      <div class="badges-wrap" style="grid-area:badges;display:flex;flex-wrap:wrap;gap:4px"><span class="pill" data-c="${rt.c}">${ic(rt.icon)}${esc(rt.txt)}</span>${badgesHTML(e)}</div>
      <div class="cov"><b class="num">${e.row.guests}</b><small>pers.</small></div>
      <div class="tbl"><span class="tn">${esc(tableLabel(e.row.tables))}</span>${tableNote}</div>
      <div class="act">${actionsHTML(e)}</div>
    </article>`;
  }
  let occupiedTables = new Set();
  const roomName = id => snapshot?.rooms?.find(r => r.id === id)?.name ?? '';

  function laneEntries(k) {
    if (k === 'later') return model.lanes.later.flatMap(g => g.entries);
    return model.lanes[k];
  }
  function renderFeed() {
    const f = $('feed');
    if (model.status === 'loading') {
      f.innerHTML = `<section class="lane" aria-busy="true" aria-label="Chargement des arrivées"><h2><button type="button" disabled><span class="ttl">Chargement des arrivées…</span></button></h2>${'<div class="skrow" aria-hidden="true"><div class="sk"></div><div class="sk"></div><div class="sk"></div><div class="sk"></div></div>'.repeat(5)}</section>`;
      return;
    }
    const total = LANES.reduce((s, L) => s + laneEntries(L.k).length, 0);
    if (!total && (model.searching || state.roomId)) {
      f.innerHTML = `<section class="lane emptybox"><h2>${model.searching ? `Aucun client ne correspond à « ${esc(state.query)} »` : 'Aucun client dans cette salle'}</h2>
        <p>Vérifiez l’orthographe, cherchez par numéro de chambre ou de table, ou effacez les filtres.</p>
        <button type="button" class="btn btn-s" data-cdf="clear" data-key="clear">Effacer la recherche et les filtres</button></section>`;
      return;
    }
    if (!total) {
      f.innerHTML = `<section class="lane emptybox"><h2>Aucun client sur ce service</h2><p>${esc(serviceName(model.service))} : aucune arrivée attendue ni client installé.</p></section>`;
      return;
    }
    const compact = state.view === 'compact' && win?.matchMedia?.('(min-width:900px)').matches;
    if (compact) { f.innerHTML = compactHTML(); return; }
    f.innerHTML = LANES.map(L => {
      const entries = laneEntries(L.k);
      const open = model.searching || state.open[L.k];
      const covers = entries.reduce((s, e) => s + e.row.guests, 0);
      let body;
      if (!entries.length) body = `<p class="empty-lane">${L.empty}</p>`;
      else if (L.k === 'later') {
        body = model.lanes.later.map(g => {
          const slotOpen = model.searching || (state.slots.get(g.quarter) ?? true);
          return `<button type="button" class="slot" data-cdf-slot="${g.quarter}" data-key="slot:${g.quarter}" aria-expanded="${slotOpen}" aria-controls="cdf-s-${g.quarter.replace(':', '')}"><span class="num">${g.quarter}</span><small>${plural(g.entries.length, 'réservation', 'réservations')} · ${g.covers}${NBSP}couverts</small>${ic('down', 'chev')}</button>
            <div class="slotbody" id="cdf-s-${g.quarter.replace(':', '')}"${slotOpen ? '' : ' hidden'}>${g.entries.map(rowHTML).join('')}</div>`;
        }).join('');
      } else body = entries.map(rowHTML).join('');
      return `<section class="lane" data-k="${L.k}" data-open="${open}" id="cdf-lane-${L.k}" aria-labelledby="cdf-h-${L.k}">
        <h2 id="cdf-h-${L.k}"><button type="button" data-cdf-lane="${L.k}" data-key="lane:${L.k}" aria-expanded="${open}" aria-controls="cdf-b-${L.k}"><span class="lane-ico">${ic(L.ico)}</span><span><span class="ttl">${L.t}</span><br><span class="sub">${entries.length} · ${covers}${NBSP}couverts${L.sub ? ` · ${L.sub}` : ''}</span></span>${ic('down', 'chev')}</button></h2>
        <div class="lane-body" id="cdf-b-${L.k}"${open ? '' : ' hidden'}>${body}</div></section>`;
    }).join('');
  }
  function compactHTML() {
    const rows = [];
    for (const L of LANES) {
      const entries = laneEntries(L.k);
      if (!entries.length) continue;
      rows.push(`<tr class="grp" id="cdf-cgrp-${L.k}" tabindex="-1"><td colspan="7">${L.t} · ${entries.length} · ${entries.reduce((s, e) => s + e.row.guests, 0)}${NBSP}couverts</td></tr>`);
      for (const e of entries) {
        const rt = relTime(e);
        const inst = e.kind === 'seated' ? installedLabel(e.row, snapshot?.now) : null;
        const hh = inst ? inst.time : formatClock(e.row.time);
        const sub = e.kind !== 'seated' ? '' : !inst ? 'résa · installation inconnue' : inst.sameDay ? '' : inst.short;
        rows.push(`<tr data-c="${rt.c}"><td><span class="hh num">${esc(hh)}</span>${sub ? `<br><small>${esc(sub)}</small>` : ''}</td><td><span class="pill" data-c="${rt.c}">${ic(rt.icon)}${esc(rt.txt)}</span></td>
          <td><b>${esc(e.label)}</b> ${guestTypeHTML(e)}</td><td class="c-cov num">${e.row.guests}</td><td>${badgesHTML(e)}</td>
          <td><b>${esc(tableLabel(e.row.tables))}</b>${e.kind === 'seated' && e.endLabel ? `<br><small>${esc(e.endLabel)}</small>` : ''}${tableBusy(e) ? `<br>${OCC}` : ''}</td><td class="c-act"><div class="act">${actionsHTML(e)}</div></td></tr>`);
      }
    }
    return `<section class="lane"><table class="ctable" aria-label="Arrivées du service, vue compacte"><thead><tr><th scope="col">Heure</th><th scope="col">État</th><th scope="col">Client</th><th scope="col">Couv.</th><th scope="col">Mentions</th><th scope="col">Table</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${rows.join('')}</tbody></table></section>`;
  }

  function sideHTML(prefix) {
    if (model.status === 'loading') return `<div class="card" aria-hidden="true"><div class="sk" style="height:18px;width:60%;margin-bottom:12px"></div><div class="sk" style="height:60px"></div></div>`;
    const verify = model.verify;
    const freeCount = model.free.reduce((s, g) => s + g.tables.length, 0);
    const chip = t => {
      const inner = `<b>T${t.number}</b>${t.nextTime ? `Réservée <span class="num">${t.nextTime}</span>` : esc(roomName(t.roomId))}`;
      return canInspect() ? `<button type="button" class="tchip" data-action="inspect-table" data-value="${t.number}" data-key="${prefix}tbl:${t.number}"${disabledAttr()}><span class="sr">Table </span>${inner}</button>`
        : `<span class="tchip">${inner}</span>`;
    };
    return `${canWalkIn() ? `<button type="button" class="btn btn-p passcta" data-action="passage" data-key="${prefix}passage"${disabledAttr()}>${ic('userplus')}Passage</button>` : ''}
      <section class="card" aria-labelledby="${prefix}vh"><h3 id="${prefix}vh">${ic('alert')}Départs à vérifier <span class="c">${plural(verify.length, 'table', 'tables')}</span></h3>
        ${verify.length ? verify.map(e => `<div class="vrow"><div><b>${esc(tableLabel(e.row.tables))}</b> <span class="who3">${esc(e.label)} · ${e.row.guests}${NBSP}pers.</span><small>${esc(e.endLabel ?? '')}</small></div>
          ${departureButton(e, {label: 'Constater'}).replace(/data-key="dep:/, `data-key="${prefix}dep:`)}</div>`).join('')
          : `<p class="hint" style="margin:0">${model.searching ? 'Aucune table à vérifier dans cette recherche.' : 'Aucune table dont la fin estimée est atteinte.'}</p>`}
        ${typeof controller.awaitingSync === 'function' && controller.awaitingSync() ? `<p class="hint" data-cdf="side-uncertain"><b>Une libération n’est pas confirmée</b> (alerte en haut) : elle n’est pas comptée ici.</p>` : ''}
        <p class="hint">La table reste occupée tant qu’un départ réel n’est pas confirmé. Rien n’est libéré automatiquement.</p></section>
      <section class="card" aria-labelledby="${prefix}fh"><h3 id="${prefix}fh">${ic('table')}Sans client enregistré <span class="c">${plural(freeCount, 'table', 'tables')}</span></h3>
        ${model.free.map(g => `<div class="cap-h">${g.capacity} places</div><div class="free">${g.tables.map(chip).join('')}</div>`).join('') ||
          `<p class="hint" style="margin:0">${model.searching ? 'Aucune table libre dans cette recherche.' : 'Toutes les tables de ce périmètre ont un client enregistré.'}</p>`}</section>
      ${model.charge ? `<section class="card" aria-labelledby="${prefix}ch"><h3 id="${prefix}ch">Charge actuelle</h3><div class="hbar"${model.charge.over ? ' data-over' : ''}><span>Seuil du service</span><span class="v num">${model.charge.current} / ${model.charge.limit}${NBSP}couv.</span><span class="bar"><i style="width:${Math.min(100, Math.round(model.charge.current / model.charge.limit * 100))}%"></i></span></div></section>` : ''}`;
  }
  function renderSide() {
    $('side').innerHTML = sideHTML('cdf-s-');
    if (drawer.open) $('drawer-side').innerHTML = sideHTML('cdf-d-');
  }

  function renderThumb() {
    const verify = model.status === 'ready' ? model.counters.verify : 0;
    $('thumb').innerHTML = `
      <button type="button" data-cdf="focus-search" data-key="th:search">${ic('search')}Chercher</button>
      <button type="button" data-cdf-jump="now" data-key="th:now">${ic('locate')}Maintenant</button>
      <button type="button" data-cdf="drawer-open" data-key="th:tables" aria-haspopup="dialog">${ic('table')}Tables${verify ? `<span class="cnt" aria-hidden="true">${verify}</span><span class="sr">, ${verify} à vérifier</span>` : ''}</button>
      ${canWalkIn() ? `<button type="button" class="p" data-action="passage" data-key="th:passage"${disabledAttr()}>${ic('userplus')}Passage</button>`
        : `<button type="button" data-cdf-jump="seated" data-key="th:seated">${ic('chair')}Installés</button>`}`;
  }

  // ---------- Départ constaté ----------
  function entryById(id) { return model?.lanes.seated.find(e => e.id === id) ?? buildCommandModel(snapshot, {allergiesVisible: allergiesVisible()}).lanes.seated.find(e => e.id === id) ?? null; }
  function rawIdentity(id) {
    const raw = (snapshot?.reservations ?? []).find(r => r.id === id);
    return raw?.status === 'seated' ? rowIdentity(raw, employee ? 'employee' : 'manager') : null;
  }
  function nextReservationOn(tables) {
    const all = buildCommandModel(snapshot, {allergiesVisible: false});
    const waiting = [...all.lanes.now, ...all.lanes.soon, ...all.lanes.later.flatMap(g => g.entries)]
      .filter(e => e.row.tables.some(n => tables.includes(n))).sort((a, b) => a.row.time.localeCompare(b.row.time));
    return waiting[0] ?? null;
  }
  function openDeparture(id, initiator) {
    if (departure) return;
    const e = entryById(id);
    const opened = controller.open(id);
    if (!e || !opened.ok) { toast(opened.message || 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.', {tone: 'verify'}); return; }
    departure = {id, ticket: opened.ticket, identity: rawIdentity(id), revision: snapshot.revision ?? null, initiator, busy: false, obsolete: null,
      undo: opened.undo, returnKey: initiator?.dataset.key ?? null, gen, ctx: ctxKey, label: tableLabel(e.row.tables)};
    const nx = nextReservationOn(e.row.tables);
    const inst = installedLabel(e.row, snapshot?.now);
    sheet.innerHTML = `
      <div class="sh-h"><div><h2 id="cdf-sh-title" tabindex="-1">Départ · ${esc(tableLabel(e.row.tables))}</h2>
        <p>${esc(e.label)} · ${e.row.guests}${NBSP}pers.${inst ? ` · ${esc(inst.text.replace(/^I/, 'i'))}` : ''}</p></div>
        <button type="button" class="x" data-cdf="sheet-close" aria-label="Fermer sans libérer">${ic('x')}</button></div>
      <div class="sh-b">
        <div data-cdf="sheet-obsolete"></div>
        ${e.estimatedEndReached
          ? `<div class="qbox">${ic('alert')}<div>${esc(e.endLabel)}.<p>C’est une estimation : la table reste occupée tant que vous n’avez pas constaté le départ réel.</p></div></div>`
          : `<div class="qbox info">${ic('info')}<div>${esc(e.endLabel ?? 'Fin estimée inconnue')} · non atteinte.<p>Vous pouvez constater un départ anticipé si le client est réellement parti.</p></div></div>`}
        ${badgesHTML(e, {claims: false})}
        <dl class="kv"><div><dt>Table</dt><dd>${esc(tableLabel(e.row.tables))}</dd></div><div><dt>Salle</dt><dd>${esc(roomName(e.roomId) || '—')}</dd></div>
          <div><dt>Prochaine réservation</dt><dd class="num">${nx ? esc(formatClock(nx.row.time)) : '—'}</dd></div></dl>
        <p class="hint">${opened.undo ? 'Après confirmation, une annulation reste possible quelques secondes si le serveur la permet.' : 'Après confirmation, la table revient dans les propositions. Aucune annulation rapide n’est disponible ici.'}</p>
        <p class="hint" data-cdf="sheet-status" role="status"></p>
      </div>
      <div class="sh-f">
        <button type="button" class="btn btn-s" data-cdf="sheet-keep">Encore à table</button>
        <button type="button" class="btn btn-p" data-cdf="sheet-confirm">${ic('out')}Confirmer le départ réel</button>
      </div>`;
    sheet.showModal();
    sheet.querySelector('[data-cdf="sheet-keep"]').focus();
    refreshDeparture();
  }
  function closeDeparture({consumed = false, force = false, restoreFocus: refocus = true} = {}) {
    if (!departure || (departure.busy && !force)) return;
    const d = departure; departure = null;
    if (!consumed) controller.cancel(d.ticket);
    if (sheet.open) sheet.close();
    if (!refocus || destroyed) return;
    const back = d.initiator?.isConnected ? d.initiator : d.returnKey ? root.querySelector(`[data-key="${CSS.escape(d.returnKey)}"]`) : null;
    (back ?? (drawer.open ? drawer.querySelector('[data-cdf="drawer-close"]') : $('feed')))?.focus({preventScroll: false});
  }
  function refreshDeparture() {
    if (!departure || departure.busy) return;
    if (departure.gen !== gen || departure.ctx !== ctxKey) { closeDeparture({force: true}); return; }
    const btn = sheet.querySelector('[data-cdf="sheet-confirm"]'), box = sheet.querySelector('[data-cdf="sheet-obsolete"]');
    if (!btn) return;
    const now = rawIdentity(departure.id);
    const same = now && departure.identity && now.version === departure.identity.version &&
      now.tableIds.join() === departure.identity.tableIds.join() && (snapshot.revision ?? null) === departure.revision;
    const a = controller.availability(departure.id);
    let reason = null;
    if (!live() || a.reason === 'offline') reason = 'Synchronisation indisponible : la confirmation est suspendue.';
    else if (!a.allowed) reason = a.message || 'Action indisponible.';
    else if (!same) reason = now ? 'Le service a été mis à jour depuis l’ouverture. Vérifiez puis rouvrez la confirmation.' : 'Ce client n’est plus installé sur ces tables.';
    if (reason) {
      departure.obsolete = reason;
      btn.disabled = true;
      box.innerHTML = `<div class="obsolete" role="alert">${esc(reason)}${now && a.allowed && live() ? ` <button type="button" class="btn btn-s btn-sm" data-cdf="sheet-reopen">Revérifier</button>` : ''}</div>`;
    } else if (departure.obsolete) {
      // Revenu identique (reconnexion) : le ticket reste valable ; le contrôleur revérifie tout.
      departure.obsolete = null; btn.disabled = false; box.innerHTML = '';
    }
  }
  async function confirmDeparture() {
    const d = departure;
    if (!d || d.busy || d.obsolete || destroyed) return;
    // Au geste : relecture de l'état courant (pas l'état du rendu) ; obsolète = rien n'est envoyé.
    update();
    if (departure !== d || d.obsolete || d.gen !== gen || d.ctx !== ctxKey) return;
    d.busy = true;
    for (const b of sheet.querySelectorAll('[data-cdf="sheet-confirm"],[data-cdf="sheet-keep"],[data-cdf="sheet-close"],[data-cdf="sheet-reopen"]')) b.disabled = true;
    sheet.querySelector('[data-cdf="sheet-confirm"]').setAttribute('aria-busy', 'true');
    sheet.setAttribute('aria-busy', 'true');
    sheet.querySelector('[data-cdf="sheet-status"]').textContent = 'Envoi au serveur… La fenêtre se fermera à la réponse.';
    sheet.querySelector('#cdf-sh-title')?.focus();
    const result = await controller.confirm(d.ticket);
    // Contexte ou dialogue remplacé pendant l'attente : rien n'est fermé, affiché ni redessiné.
    if (destroyed || departure !== d || d.gen !== gen) return;
    // Lecture déjà passée à un autre contexte sans update : purge propre puis contexte courant,
    // sans aucun message de l'ancien.
    if (!shownContextCurrent() || d.ctx !== ctxKey) {
      update();
      if (departure === d) { closeDeparture({consumed: true, force: true}); purge({clearIdentity: false}); update(); }
      return;
    }
    closeDeparture({consumed: true, force: true});
    const label = d.label;
    if (result.ok) toast(controller.settlingRow?.(d.id) ? `${label} : départ enregistré — actualisation du plan…` : `${label} libérée.`, {receipt: result.receipt});
    else if (result.code === 'verify') toast(result.mutation === 'acknowledged'
      ? 'Résultat à vérifier : le serveur a répondu, mais l’écran n’a pas pu le confirmer. Contrôlez le plan avant toute nouvelle action.'
      : 'Résultat à vérifier : la réponse est inconnue. Contrôlez le plan avant toute nouvelle action.', {tone: 'verify', sticky: true});
    else toast(result.message || 'Libération impossible. Vérifiez le plan.', {tone: 'verify'});
    update();
  }

  // ---------- Messages et annulation ----------
  let toastSeq = 0;
  function toast(text, {receipt = null, tone = null, sticky = false} = {}) {
    // Défense en profondeur : jamais de message si l'écran n'est plus celui du contexte lu.
    if (destroyed || !shownContextCurrent()) return;
    const id = ++toastSeq;
    const el = doc.createElement('div');
    el.className = 'toast'; if (tone) el.dataset.tone = tone;
    if (tone === 'verify') el.setAttribute('role', 'alert');
    el.innerHTML = `<span class="tx">${esc(text)}</span>`;
    const entry = {el, receipt, timer: null, timers: [], gen};
    el.insertAdjacentHTML('beforeend', `<button type="button" class="btn btn-sm" data-cdf-dismiss="${id}" aria-label="Fermer le message">${ic('x')}</button>`);
    $('toasts').append(el);
    toasts.set(id, entry);
    // B1R1 : « Annuler » seulement si le reçu est éligible sur la projection COURANTE. S'il ne l'est
    // pas encore (instantané pas encore rafraîchi), refreshToasts() l'ajoutera plus tard, dans la
    // fenêtre d'origine seulement (le contrôleur en est juge).
    if (receipt) syncUndo(id);
    if (!sticky && !receipt) entry.timers.push(win.setTimeout(() => dismiss(id), 6000));
    else if (receipt && !sticky) entry.timers.push(win.setTimeout(() => dismiss(id), Math.max(6000, receipt.expiresAt - Date.now() + 500)));
  }
  function dropUndo(id) { const t = toasts.get(id); if (!t) return; win.clearTimeout(t.timer); t.timer = null; t.el.querySelector('[data-cdf-undo]')?.remove(); }
  /** Ajoute ou retire « Annuler » selon l'éligibilité courante du reçu (jamais hors fenêtre). */
  function syncUndo(id) {
    const t = toasts.get(id);
    if (!t?.receipt || t.gen !== gen) return;
    const left = typeof controller.undoRemainingMs === 'function' ? controller.undoRemainingMs(t.receipt)
      : controller.undoAvailable(t.receipt) ? Math.max(0, t.receipt.expiresAt - Date.now()) : 0;
    const btn = t.el.querySelector('[data-cdf-undo]');
    if (left <= 0) { if (btn) dropUndo(id); return; }
    if (btn) return;
    t.el.querySelector('[data-cdf-dismiss]').insertAdjacentHTML('beforebegin', `<button type="button" class="btn btn-sm" data-cdf-undo="${id}">${ic('undo')}Annuler</button>`);
    win.clearTimeout(t.timer);
    t.timer = win.setTimeout(() => dropUndo(id), left);
  }
  function dismiss(id) { const t = toasts.get(id); if (!t) return; win.clearTimeout(t.timer); t.timers.forEach(x => win.clearTimeout(x)); t.el.remove(); toasts.delete(id); }
  function refreshToasts() {
    for (const [id, t] of toasts) if (t.receipt) syncUndo(id);
  }
  async function undo(id) {
    const t = toasts.get(id);
    if (!t?.receipt || t.gen !== gen || destroyed) return;
    const btn = t.el.querySelector('[data-cdf-undo]');
    if (!btn || btn.disabled) return;
    // Au geste : le reçu doit être encore éligible sur l'état courant.
    if (!controller.undoAvailable(t.receipt)) { dropUndo(id); update(); return; }
    btn.disabled = true;
    const bound = gen;
    const result = await controller.undo(t.receipt);
    // Contexte purgé pendant l'attente : aucun message ni rafraîchissement pour l'ancienne table.
    if (destroyed || bound !== gen) return;
    if (!shownContextCurrent()) { update(); return; }
    dismiss(id);
    if (result.ok) toast('Libération annulée.');
    else if (result.code === 'verify') toast('Résultat à vérifier : contrôlez le plan avant toute nouvelle action.', {tone: 'verify', sticky: true});
    else toast(result.message, {tone: 'verify'});
    update();
  }

  // ---------- Tiroir Tables (< 900 px) ----------
  function openDrawer(initiator) {
    if (drawer.open) return;
    drawerReturn = initiator;
    $('drawer-side').innerHTML = sideHTML('cdf-d-');
    drawer.showModal();
    drawer.querySelector('[data-cdf="drawer-close"]').focus();
  }
  function closeDrawer({restoreFocus: refocus = true} = {}) {
    if (!drawer.open) return;
    drawer.close();
    const back = drawerReturn?.isConnected ? drawerReturn : root.querySelector('[data-key="th:tables"]');
    drawerReturn = null;
    if (refocus && !destroyed) back?.focus();
  }

  // ---------- Garde locale des actions déléguées (data-action) ----------
  // Relit l'état courant au clic (droits, en ligne, fraîcheur, accompagnement) : une action
  // devenue impossible n'est pas transmise. Le raccord B devra refaire ce contrôle lui-même.
  function actionAllowed(action, value) {
    const snap = read();
    if (!(snap?.loaded === true && snap.fresh === true && netOnline())) return false;
    const r = employee ? (snap.employeeRights ?? {}) : null;
    if (employee && !r.defaultScope) return false;
    const m = buildCommandModel(snap, {allergiesVisible: false, claimOf: claimOf ?? defaultClaim});
    if (m.status !== 'ready' || m.readOnly) return false;
    const entries = [...m.lanes.now, ...m.lanes.soon, ...m.lanes.later.flatMap(g => g.entries), ...m.lanes.seated];
    switch (action) {
      case 'passage': return employee ? r.canWalkIn === true : can.walkIn === true;
      case 'inspect-table': return !employee && can.inspect === true && m.free.some(g => g.tables.some(t => String(t.number) === String(value)));
      case 'select': case 'employee-record': {
        if (employee !== (action === 'employee-record')) return false;
        const e = entries.find(x => x.id === value);
        if (!e) return false;
        const g = gateOf(e.row);
        if (g && !g.allowed) return false;
        if (e.kind === 'seated') { const a = controller.availability(e.id); return employee && a.allowed && a.path === 'employee-handoff'; }
        if (e.claim === 'other') return false;
        return employee ? r.canAccompany === true || r.canInstall === true : can.install === true;
      }
      default: return false;
    }
  }
  function onGuard(event) {
    const t = event.target.closest?.('button[data-action],button[data-cdf-depart],button[data-cdf-undo]');
    if (!t || !root.contains(t) || t.disabled) return;
    if (!shownContextCurrent()) {
      // L'écran montre un autre contexte (compte, établissement, session, droits) que celui lu
      // maintenant : rien n'est transmis, aucun message ; purge puis affichage du contexte courant.
      event.preventDefault(); event.stopImmediatePropagation();
      update();
      return;
    }
    if (!t.dataset.action || actionAllowed(t.dataset.action, t.dataset.value)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    update();
    toast('Action indisponible : la situation a changé. L’écran vient d’être mis à jour.', {tone: 'verify'});
  }

  // ---------- Affordance de défilement horizontal (indicateurs, salles) ----------
  function refreshScrollHints() {
    for (const w of root.querySelectorAll('.hscroll')) {
      const sc = w.firstElementChild;
      if (sc) w.dataset.more = String(sc.scrollWidth - sc.clientWidth - sc.scrollLeft > 4);
    }
  }
  const onScroll = event => { if (event.target?.parentElement?.classList?.contains('hscroll')) refreshScrollHints(); };
  const onResize = () => refreshScrollHints();

  // ---------- Événements ----------
  function onClick(event) {
    const t = event.target.closest('button,a');
    if (!t || !root.contains(t) || t.disabled) return;
    const d = t.dataset;
    if (d.cdfDepart) { event.preventDefault(); openDeparture(d.cdfDepart, t); return; }
    if (d.cdfRoom !== undefined) { state.roomId = d.cdfRoom || null; update(); return; }
    if (d.cdfLane) { state.open[d.cdfLane] = !state.open[d.cdfLane]; update(); return; }
    if (d.cdfSlot) { state.slots.set(d.cdfSlot, !(state.slots.get(d.cdfSlot) ?? true)); update(); return; }
    if (d.cdfView) { state.view = d.cdfView; update(); return; }
    if (d.cdfJump) { jump(d.cdfJump, t); return; }
    if (d.cdfUndo) { void undo(Number(d.cdfUndo)); return; }
    if (d.cdfDismiss) { dismiss(Number(d.cdfDismiss)); return; }
    switch (d.cdf) {
      case 'sheet-keep': case 'sheet-close': if (!departure?.busy) closeDeparture(); return;
      case 'sheet-confirm': void confirmDeparture(); return;
      case 'sheet-reopen': { if (departure?.busy) return; const id = departure?.id, init = departure?.initiator; closeDeparture(); if (id) openDeparture(id, init); return; }
      case 'drawer-open': openDrawer(t); return;
      case 'drawer-close': closeDrawer(); return;
      case 'clear': state.query = ''; state.roomId = null; syncInputs(); update(); root.querySelector('[data-cdf="q"]').focus(); return;
      case 'focus-search': { const q = visibleSearch(); q?.focus(); q?.scrollIntoView({block: 'center'}); return; }
      case 'theme': root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; renderStatus(); return;
      case 'fs': toggleFullscreen(); return;
      // B3b : lecture serveur demandée par un geste (une seule en cours) ; la preuve est jugée par le contrôleur.
      // B3bR2 : sortie explicite quand l'hôte n'offre pas de resynchronisation prouvée (relecture complète).
      case 'reload': if (typeof onReload === 'function') onReload(); return;
      case 'resync': if (typeof onResync === 'function' && !resyncBusy) { resyncBusy = true; renderBanner();
        Promise.resolve().then(() => onResync()).catch(() => {}).finally(() => { resyncBusy = false; if (!destroyed) update(); }); } return;
    }
    // data-action : remonte tel quel au gestionnaire délégué d'Express (raccord B). Dans le
    // tiroir, on le ferme d'abord pour rendre la main à la fiche existante.
    if (d.action && drawer.open) closeDrawer();
  }
  function visibleSearch() {
    return [...root.querySelectorAll('input[type="search"]')].find(i => i.getClientRects().length) ?? null;
  }
  function jump(target, from) {
    if (target === 'verify') {
      if (win.matchMedia?.('(max-width:899px)').matches) { openDrawer(from); return; }
      root.querySelector('#cdf-s-vh')?.scrollIntoView({block: 'start'});
      root.querySelector('#cdf-s-vh')?.closest('.card')?.querySelector('button:not([disabled])')?.focus({preventScroll: true});
      return;
    }
    state.open[target] = true; update();
    // Cible réelle : file du fil, sinon groupe de la vue compacte, sinon repli sur le fil.
    let lane = root.querySelector(`#cdf-lane-${target}`), grp = root.querySelector(`#cdf-cgrp-${target}`);
    if (!lane && !grp) { state.view = 'feed'; update(); lane = root.querySelector(`#cdf-lane-${target}`); }
    if (lane) { lane.scrollIntoView({block: 'start'}); root.querySelector(`[data-cdf-lane="${target}"]`)?.focus({preventScroll: true}); }
    else if (grp) { grp.scrollIntoView({block: 'start'}); grp.focus({preventScroll: true}); }
  }
  function toggleFullscreen() {
    const el = doc.documentElement;
    state.fs = !state.fs;
    if (state.fs && el.requestFullscreen && !doc.fullscreenElement) el.requestFullscreen().catch(() => {});
    if (!state.fs && doc.fullscreenElement && doc.exitFullscreen) doc.exitFullscreen().catch(() => {});
    renderStatus();
  }
  function syncInputs() { for (const i of root.querySelectorAll('input[type="search"]')) if (i.value !== state.query) i.value = state.query; }
  function onInput(event) {
    if (event.target.matches?.('input[type="search"]')) { state.query = event.target.value; syncInputs(); update(); }
  }
  // Fermeture par Échap / clic sur le fond : le ticket est détruit, le focus revient à l'initiateur.
  const onSheetCancel = event => { event.preventDefault(); if (!departure?.busy) closeDeparture(); };
  const onDrawerCancel = event => { event.preventDefault(); closeDrawer(); };
  // Fermeture native (geste retour système) : pendant l'envoi la fenêtre reste affichée ;
  // sinon le ticket est annulé comme pour « Encore à table ».
  const onSheetClose = () => {
    if (destroyed || !departure) return;
    if (departure.busy) sheet.showModal(); else closeDeparture();
  };
  const onBackdrop = event => {
    if (event.target === sheet && !departure?.busy) closeDeparture();
    if (event.target === drawer) closeDrawer();
  };
  const onFsChange = () => { if (!doc.fullscreenElement && state.fs) { state.fs = false; renderStatus(); } };

  const onNet = () => update();
  root.addEventListener('click', onGuard, true);
  root.addEventListener('click', onClick);
  root.addEventListener('click', onBackdrop);
  root.addEventListener('scroll', onScroll, true);
  win?.addEventListener?.('online', onNet);
  win?.addEventListener?.('offline', onNet);
  win?.addEventListener?.('resize', onResize);
  root.addEventListener('input', onInput);
  sheet.addEventListener('cancel', onSheetCancel);
  sheet.addEventListener('close', onSheetClose);
  drawer.addEventListener('cancel', onDrawerCancel);
  doc.addEventListener('fullscreenchange', onFsChange);
  update();

  return Object.freeze({
    update,
    /**
     * Déconnexion, changement de compte/établissement/session, révocation, remontage : tickets
     * et reçus deviennent invalides (A1R3) ; recherche, messages, tiroir, confirmation et
     * identité affichée sont purgés. `identity` : nouvelle identité à afficher, sinon aucune.
     */
    invalidate({identity: next = null} = {}) {
      if (destroyed) return;
      const hadFocus = root.contains(doc.activeElement);
      purge({nextIdentity: next});
      ctxKey = null;
      update();
      if (hadFocus && !root.contains(doc.activeElement)) $('feed').focus({preventScroll: true});
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; gen++;
      controller.invalidate();
      closeDeparture({force: true, restoreFocus: false}); closeDrawer({restoreFocus: false}); ro?.disconnect(); win?.removeEventListener?.('resize', measure); root.removeEventListener('focusin', onFocusIn);
      for (const id of [...toasts.keys()]) dismiss(id);
      root.removeEventListener('click', onGuard, true); root.removeEventListener('click', onClick); root.removeEventListener('click', onBackdrop);
      root.removeEventListener('input', onInput); root.removeEventListener('scroll', onScroll, true);
      sheet.removeEventListener('cancel', onSheetCancel); sheet.removeEventListener('close', onSheetClose); drawer.removeEventListener('cancel', onDrawerCancel);
      win?.removeEventListener?.('online', onNet); win?.removeEventListener?.('offline', onNet); win?.removeEventListener?.('resize', onResize);
      doc.removeEventListener('fullscreenchange', onFsChange);
      root.innerHTML = '';
    }
  });
}
