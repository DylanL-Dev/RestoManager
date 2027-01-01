// RM-RELEASE-05-SESSIONS — ouverture du poste et session personnelle (d'après la maquette #359).
//
// Rendu et petits utilitaires sans réseau ni stockage : le poste (rm-employee-station.mjs)
// appelle le gateway #355 et décide de l'état. Ce module n'accorde aucun droit : il affiche
// ceux que le serveur renvoie. Réception et Administration ne s'ouvrent jamais par PIN : elles
// renvoient à l'accès protégé existant du site Responsable (Supabase Auth), sans
// authentification parallèle.

import {esc} from './rm-employee-ui.mjs?v=sess1-lf405-claim1-lf366-policy1';

/* Tracés Lucide 1.79.0 (lucide-local.js), en SVG en ligne pour survivre aux repeints. */
const PATHS = {
  utensils: '<path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/>',
  hotel: '<path d="M10 22v-6.57"/><path d="M12 11h.01"/><path d="M12 7h.01"/><path d="M14 15.43V22"/><path d="M15 16a5 5 0 0 0-6 0"/><path d="M16 11h.01"/><path d="M16 7h.01"/><path d="M8 11h.01"/><path d="M8 7h.01"/><rect x="4" y="2" width="16" height="20" rx="2"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  wifiOff: '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  logout: '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  lock: '<circle cx="12" cy="16" r="1"/><rect x="3" y="10" width="18" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/>',
  link: '<path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" x2="16" y1="12" y2="12"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>'
};
export const svg = name => `<svg class="rmemp-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name] || ''}</svg>`;

const HEX = /^#[0-9a-f]{6}$/i;
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
export const ROLE_LABELS = Object.freeze({server: 'Serveur', host: 'Accueil Restaurant'});
export const TABS = Object.freeze([
  ['restaurant', 'Restaurant', 'utensils'],
  ['reception', 'Réception', 'hotel'],
  ['admin', 'Administration', 'shield']
]);
export const IDLE_DEFAULT_SECONDS = 300;
const PAIR_FRAGMENT = /^#pair=([a-f0-9]{64})$/;

/* ——— Adresses du site Responsable (accès protégé existant) ——— */
// Generated dedicated station packages bind the UI to one exact HTTPS origin.
// Absence preserves the existing laboratory package; server CORS/credentials remain authoritative.
export function stationOriginAllowed(doc, loc) {
  const marker = doc.querySelector('meta[name="rm-station-origin"]');
  if (!marker) return true;
  try {
    const expected = new URL(marker.content);
    return expected.protocol === 'https:' && expected.origin === marker.content &&
      loc.protocol === 'https:' && loc.origin === expected.origin && !expected.username && !expected.password;
  } catch { return false; }
}

export function managerOrigin(doc, loc) {
  const value = doc.querySelector('meta[name="rm-manager-origin"]')?.content ?? '';
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1'].includes(url.hostname) && ['localhost', '127.0.0.1'].includes(loc.hostname);
    if (url.origin !== value || url.origin === loc.origin) return null;
    if (url.protocol === 'https:' && !url.hostname.endsWith('.github.io')) return url.origin;
    return local && url.protocol === 'http:' ? url.origin : null;
  } catch { return null; }
}
export function managerLinks(origin) {
  if (!origin) return null;
  const page = origin + '/v3-connected.html';
  return {reception: page, admin: page + '#administration', pair: page + '?rm-poste=associer#administration'};
}

/* Code d'association transmis par le Responsable dans le fragment (jamais envoyé au serveur
 * web), lu une fois puis effacé de l'adresse et de l'historique. */
export function takePairFragment(loc, hist) {
  const match = PAIR_FRAGMENT.exec(loc.hash || '');
  if (!loc.hash.startsWith('#pair=')) return null;
  hist.replaceState(null, '', loc.pathname + loc.search);
  return match ? match[1] : null;
}

export function idleSeconds(doc) {
  const value = Number(doc.querySelector('meta[name="rm-station-idle-seconds"]')?.content);
  return Number.isInteger(value) && value >= 15 && value <= 3600 ? value : IDLE_DEFAULT_SECONDS;
}

/* ——— Thème du poste : système, clair ou sombre ——— */
export const THEMES = Object.freeze(['auto', 'light', 'dark']);
const THEME_META = {auto: ['monitor', 'Thème : système'], light: ['sun', 'Thème : clair'], dark: ['moon', 'Thème : sombre']};
export const nextTheme = value => THEMES[(THEMES.indexOf(value) + 1) % THEMES.length] || 'auto';
export function applyTheme(doc, value) {
  const theme = THEMES.includes(value) ? value : 'auto';
  if (theme === 'auto') delete doc.documentElement.dataset.theme;
  else doc.documentElement.dataset.theme = theme;
  return theme;
}
export function renderThemeButton(theme) {
  const [name, label] = THEME_META[theme] || THEME_META.auto;
  return `<button type="button" class="rmemp-btn rmst-icon" data-rmemp-action="theme" aria-label="${label}" title="${label}">${svg(name)}</button>`;
}

/* ——— Verrouillage après inactivité ——— */
export function createIdleLock({win, seconds, onIdle}) {
  let timer = null;
  let armed = false;
  const reset = () => {
    if (!armed) return;
    win.clearTimeout(timer);
    timer = win.setTimeout(() => { armed = false; onIdle(); }, seconds * 1000);
  };
  const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
  for (const name of events) win.addEventListener(name, reset, {passive: true, capture: true});
  return {
    arm() { armed = true; reset(); },
    disarm() { armed = false; win.clearTimeout(timer); },
    destroy() { armed = false; win.clearTimeout(timer); for (const name of events) win.removeEventListener(name, reset, {capture: true}); }
  };
}

/* ——— Éléments communs ——— */
export function renderNetwork(online) {
  return online
    ? `<span class="rmst-net ok" role="status">${svg('wifi')}<span>En ligne</span></span>`
    : `<span class="rmst-net off" role="status">${svg('wifiOff')}<span>Hors ligne</span></span>`;
}

// B3aR1 — Marque VISIBLE du poste classique alignée sur LiveFloor (même marque que le poste V2) ; aucun nom
// interne (classes rmst-*, clés restomanager.*) n'est renommé.
const LF_MARK = '<svg width="36" height="36" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><rect width="256" height="256" rx="56" fill="#0B2A23"/><g transform="translate(2.56 2.56) scale(0.98)"><path fill="#F3F6F1" d="M44 32H74A12 12 0 0 1 86 44V88A82 82 0 0 0 168 170H212A12 12 0 0 1 224 182V212A12 12 0 0 1 212 224H104A72 72 0 0 1 32 152V44A12 12 0 0 1 44 32z"/><circle fill="#3DDC97" cx="168" cy="88" r="56"/></g></svg>';
function renderTop({online, theme, trailing = ''}) {
  return `<header class="rmst-top">
    <span class="rmst-brand"><span class="rmst-logo" aria-hidden="true">${LF_MARK}</span><span><b>Live</b>Floor<small>Poste du service</small></span></span>
    <span class="rmst-sp"></span>${renderNetwork(online)}${renderThemeButton(theme)}${trailing}
  </header>`;
}

export function renderProfileTile(profile) {
  const color = HEX.test(profile.rankColor || '') ? profile.rankColor : '#e9b872';
  const role = ROLE_LABELS[profile.role] || 'Employé';
  const detail = profile.role === 'host' ? 'Tout l’établissement'
    : profile.rankName ? `Rang ${esc(profile.rankName)}` : 'Aucun rang pour ce service';
  const locked = profile.locked === true;
  return `<button type="button" class="rmemp-profile rmst-profile" data-rmemp-action="pick-profile" data-profile-id="${esc(profile.id)}"
      ${locked ? 'aria-disabled="true"' : ''} aria-label="${esc(profile.displayName)} · ${role}${locked ? ' · PIN verrouillé' : ''}">
    <span class="rmemp-avatar" style="--rmemp-rank:${color}" aria-hidden="true">${esc(initials(profile.displayName))}</span>
    <span class="rmemp-profile-text"><b>${esc(profile.displayName)}</b><small>${role} · ${detail}</small>
      ${locked ? `<span class="rmst-chip err">${svg('lock')}PIN verrouillé · voir le responsable</span>` : ''}</span>
    ${svg('chevron')}
  </button>`;
}

function renderRestaurant({paired, profiles, links, loading}) {
  if (!paired) {
    return `<div class="rmst-card" id="rmstPairing">
      <p class="rmst-badge warn">${svg('link')}Poste non associé</p>
      <h2 class="rmst-h2">Associez ce poste à votre établissement</h2>
      <p class="rmst-lead">Un responsable se connecte avec son accès protégé habituel. Les profils de l’équipe s’afficheront ensuite ici, et seulement ici.</p>
      ${links ? `<a class="rmemp-btn p rmst-wide" href="${esc(links.pair)}" data-rmst-link="pair">${svg('shield')}Associer avec un compte responsable</a>` : ''}
      <details class="rmst-details"><summary>J’ai un code d’association</summary>
        <form id="employeePair" class="rmst-form" autocomplete="off">
          <label>Code d’association <input name="credential" type="password" minlength="64" maxlength="64" required
            spellcheck="false" autocapitalize="off" autocomplete="off"></label>
          <button class="rmemp-btn" type="submit">${svg('key')}Associer le poste</button>
        </form>
      </details>
    </div>`;
  }
  if (loading) return '<p class="rmst-lead" role="status">Chargement des profils…</p>';
  if (!profiles.length) {
    return `<div class="rmst-card"><p class="rmemp-empty">${svg('users')}<b>Aucun profil disponible</b>
      <span>Aucun service n’est ouvert, ou aucun profil n’a été créé dans Gestion → Mon établissement → Équipe et accès.</span></p>
      <button type="button" class="rmemp-btn" data-rmemp-action="reload-profiles">${svg('refresh')}Actualiser les profils</button></div>`;
  }
  return `<ul class="rmst-profiles" role="list" aria-label="Profils de l’équipe">${profiles.map(p => `<li>${renderProfileTile(p)}</li>`).join('')}</ul>
    <div class="rmst-row"><p class="rmst-foot">${svg('info')}<span>Code personnel à 4 chiffres. Il n’est jamais enregistré sur cet appareil.</span></p>
    <button type="button" class="rmemp-btn ghost" data-rmemp-action="reload-profiles">${svg('refresh')}Actualiser</button></div>`;
}

function renderProtected({kind, links}) {
  const reception = kind === 'reception';
  const title = reception ? 'Espace Réception' : 'Administration';
  const text = reception
    ? 'La Réception travaille avec son propre compte : arrivées hôtel, disponibilités et messages au restaurant. Les tables restent en consultation.'
    : 'Gestion de l’établissement, de l’équipe et des postes. Accès réservé au responsable, avec son identifiant et son mot de passe.';
  return `<div class="rmst-admin">
    <span class="rmst-shield" aria-hidden="true">${svg(reception ? 'hotel' : 'shield')}</span>
    <div><h2 class="rmst-h2">${title}</h2><p>${text}</p>
      <p class="rmst-note">${svg('lock')}<span>Accès protégé existant. <b>Jamais par code PIN.</b></span></p></div>
    ${links ? `<a class="rmemp-btn p" href="${esc(reception ? links.reception : links.admin)}" data-rmst-link="${kind}">${svg('external')}Ouvrir l’accès protégé</a>`
      : '<p class="rmst-note" role="status">Adresse du site Responsable non configurée sur ce poste.</p>'}
  </div>`;
}

/* Écran commun « Qui prend le service ? » avec onglets accessibles (flèches, Début, Fin). */
export function renderOpening({tab = 'restaurant', paired, profiles = [], links, message = '', online = true, theme = 'auto', loading = false} = {}) {
  const current = TABS.some(([key]) => key === tab) ? tab : 'restaurant';
  const tabs = TABS.map(([key, label, name]) => `<button type="button" role="tab" id="rmst-tab-${key}" aria-controls="rmst-panel"
      aria-selected="${key === current}" tabindex="${key === current ? 0 : -1}" data-rmemp-action="tab" data-tab="${key}">${svg(name)}<span>${label}</span></button>`).join('');
  const panel = current === 'restaurant' ? renderRestaurant({paired, profiles, links, loading})
    : renderProtected({kind: current, links});
  return `<section class="rmst-screen">${renderTop({online, theme})}
    <div class="rmst-body"><div class="rmst-home">
      <div><h1 class="rmst-h1" tabindex="-1">Qui prend le service ?</h1>
      <p class="rmst-lead">Choisissez votre espace, puis votre profil.</p></div>
      <p class="employee-status rmst-msg" role="status" aria-live="polite">${esc(message)}</p>
      <div class="rmst-tabs" role="tablist" aria-label="Espaces">${tabs}</div>
      <div class="rmst-panel" id="rmst-panel" role="tabpanel" aria-labelledby="rmst-tab-${current}">${panel}</div>
    </div></div></section>`;
}

/* Saisie du PIN (ouverture) ou déverrouillage : le pavé #350 est monté dans #employeePin. */
export function renderPinScreen({locked = false, online = true, theme = 'auto', message = ''} = {}) {
  return `<section class="rmst-screen${locked ? ' rmst-locked' : ''}">${renderTop({online, theme})}
    <div class="rmst-body rmst-center">
      ${locked ? `<p class="rmst-badge info">${svg('lock')}Poste verrouillé</p>` : ''}
      <p class="employee-status rmst-msg" role="status" aria-live="polite">${esc(message)}</p>
      <div id="employeePin" class="rmst-pin"></div>
      ${online ? '' : `<p class="rmst-note">${svg('wifiOff')}<span>Hors ligne : la vérification du code reprendra au retour du réseau.</span></p>`}
      <div class="rmst-row rmst-center-row">
        ${locked ? `<button type="button" class="rmemp-btn" data-rmemp-action="switch-user">${svg('users')}Changer d’utilisateur</button>` : ''}
      </div>
    </div></section>`;
}

/* Écran d'attente : synchronisation interrompue, aucun rang, etc. */
export function renderNotice({title, text = '', online = true, theme = 'auto', message = '', actions = ''} = {}) {
  return `<section class="rmst-screen">${renderTop({online, theme})}
    <div class="rmst-body rmst-center"><div class="rmst-card rmst-narrow">
      <h1 class="rmst-h1 rmst-h1-sm" tabindex="-1">${esc(title)}</h1>
      ${text ? `<p class="rmst-lead">${esc(text)}</p>` : ''}
      <p class="employee-status rmst-msg" role="status" aria-live="polite">${esc(message)}</p>
      <div class="rmst-row">${actions}</div></div></div></section>`;
}

/* Barre de session intégrée à la coquille Service : réseau, thème, verrouillage. */
export function renderSessionTools({online, theme}) {
  return `<span class="rmst-tools">${renderNetwork(online)}${renderThemeButton(theme)}
    <button type="button" class="rmemp-btn" data-rmemp-action="lock" aria-keyshortcuts="Alt+V" aria-label="Verrouiller" title="Verrouiller (Alt+V)">${svg('lock')}<span class="rmemp-hide-s">Verrouiller</span></button></span>`;
}

// A pending close is separate from the active session and cannot restore a service view.
export function createClosureConfirmation(storage, request) {
  const key = 'restomanager.employee.pending-close';
  let inFlight;
  return {
    pending:()=>storage.getItem(key) !== null,
    start(post,session) {
      if (storage.getItem(key) === null) storage.setItem(key,JSON.stringify({post,session}));
    },
    confirm() {
      if (inFlight) return inFlight;
      const saved = storage.getItem(key);
      if (saved === null) return Promise.resolve(true);
      inFlight = (async()=>{
        try {
          const result = await request('close',JSON.parse(saved));
          if (result?.ok !== true) return false;
          storage.removeItem(key);
          return true;
        } catch { return false; }
      })().finally(()=>{inFlight = null;});
      return inFlight;
    }
  };
}
