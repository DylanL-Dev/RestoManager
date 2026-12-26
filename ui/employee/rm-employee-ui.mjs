// RM-RELEASE-05-EMPLOYEE-UX — composants UI réutilisables des profils employés.
//
// Module isolé : aucune page de RestoManager ne le charge encore (raccordement documenté
// dans docs/ui-library/employee-ux.md). Il ne fait aucun appel réseau, n'écrit dans aucun
// stockage (localStorage, sessionStorage, IndexedDB, cookies, Cache) et n'accorde aucun droit :
// il AFFICHE les droits que le serveur lui transmet. Toute action (accompagner, installer,
// ouvrir la Disposition, vérifier un PIN) reste à valider côté serveur par l'appelant.
//
// Source visuelle : maquette validée #346 (docs/design/rm-release-05-ux) et Design System
// (ui/tokens.css). Libellés repris : Arrivées, Je l'accompagne, Installer à T…, Mon rang, Tout,
// Consultation · Réception, Passage sans réservation.

/* ——— Utilitaires ——— */
const ESC = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ESC[c]);
const HEX = /^#[0-9a-f]{6}$/i;
const safeColor = value => (HEX.test(String(value || '')) ? value : '#e9b872');
const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';

/* Tracés Lucide (identiques à rm-livefloor.js et à la maquette #346). */
const ICONS = {
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  bed: '<path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"/>',
  walk: '<circle cx="13" cy="4" r="2"/><path d="m9 20 3-6 3 3v4M6 12l3-4 4 1 3 3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  door: '<path d="M13 4h3a2 2 0 0 1 2 2v14M2 20h3M13 20h9M10 12v.01M13 4.56v16.16a1 1 0 0 1-1.24.97L5 20V5.56a2 2 0 0 1 1.51-1.94l4-1A2 2 0 0 1 13 4.56z"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  del: '<path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z"/><path d="m18 9-6 6M12 9l6 6"/>',
  layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
  min: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>',
  switch: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>'
};
export const icon = name => `<svg class="rmemp-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

/* ——— Supports ———
 * Même requête que la Disposition plein écran de rm-livefloor.js (dispositionLayout) : la
 * Disposition n'est proposée qu'en tablette paysage et sur ordinateur. */
export const DISPOSITION_LAYOUT_QUERY = '(min-width:1024px) and (min-height:600px) and (orientation:landscape), (min-width:901px) and (pointer:fine)';
export const LAYOUTS = Object.freeze(['phone', 'tablet-portrait', 'tablet-landscape', 'desktop']);

export function layoutForViewport({width, height, finePointer = false} = {}) {
  const w = Number(width) || 0, h = Number(height) || 0;
  if (w < 600 || (h > 0 && h < 600 && !finePointer)) return 'phone';
  if (w >= 1280) return 'desktop';
  if (w >= 1024 && w > h) return 'tablet-landscape';
  if (finePointer && w >= 1024) return 'desktop';
  return 'tablet-portrait';
}

/* ——— Droits fournis par le serveur ———
 * Lecture stricte : seul `true` vaut oui, tout le reste vaut non. Aucune déduction à partir
 * du rôle ou du nom : l'interface ne fabrique aucun droit. `mine` n'est proposé que si le
 * serveur l'annonce ET fournit le rang de l'employé. */
const SCOPE_LABELS = {mine: 'Mon rang', all: 'Tout'};

export function readServerRights(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const rank = p.rank && typeof p.rank === 'object' ? p.rank : null;
  const rankId = rank && typeof rank.id === 'string' && rank.id ? rank.id : null;
  const declared = Array.isArray(p.scopes) ? p.scopes : [];
  const legacy=p.workPolicy===undefined;
  const policy=p.workPolicy===1;
  let scopes = ['mine', 'all'].filter(s => declared.includes(s) && (s !== 'mine' || rankId));
  if(!legacy){
    // New contract: only the explicit server-selected scope is accepted.
    // Unknown contract or contradictory rank/scope cannot grant any action.
    scopes=policy&&scopes.includes(p.defaultScope)&&
      ((p.defaultScope==='all'&&p.rank===null)||(p.defaultScope==='mine'&&rankId))?[p.defaultScope]:[];
  }
  const defaultScope = scopes.includes(p.defaultScope) ? p.defaultScope : (legacy?(scopes[0] ?? null):null);
  const flag = key => Boolean(defaultScope && p.can && typeof p.can === 'object' && p.can[key] === true);
  const rights = {
    employeeId: typeof p.employeeId === 'string' ? p.employeeId : null,
    displayName: String(p.displayName || ''),
    roleLabel: String(p.roleLabel || ''),
    rankId,
    rankName: rankId ? String(rank.name || '') : '',
    rankColor: rankId ? safeColor(rank.color) : null,
    scopes: Object.freeze(scopes),
    defaultScope,
    canAccompany: flag('accompany'),
    canInstall: flag('install'),
    canWalkIn: flag('walkIn'),
    canEditLayout: flag('editLayout'),
    canRelease: legacy?Boolean(rankId&&defaultScope):flag('release'),
    canReassign: legacy?Boolean(rankId&&defaultScope==='mine'):flag('reassign'),
    canViewAllergies: legacy?Boolean(defaultScope):flag('allergies'),
    workPolicy: policy?1:legacy?undefined:null
  };
  rights.readOnly = !rights.canAccompany && !rights.canInstall && !rights.canWalkIn && !rights.canRelease && !rights.canReassign;
  return Object.freeze(rights);
}

// UI affordance only; the verified server still checks every action and scope.
export function employeeOperationAllowed(rights,operation){
  if(!rights?.defaultScope)return false;
  const key={accompany:'canAccompany','cancel-claim':'canAccompany',install:'canInstall',release:'canRelease',reassignment:'canReassign'}[operation];
  return key!==undefined&&rights[key]===true;
}

// LF-OPS-P0: the server's own_claim is the only proof accepted for resume.
// A missing capability keeps the previously deployed OFF path unchanged.
export function employeeEscortDecision(marker, row, rights, fresh) {
  if (marker === undefined) return 'legacy';
  if (marker !== 1 || fresh !== true || !row ||
      typeof row.claimed !== 'boolean' || typeof row.own_claim !== 'boolean' ||
      (row.own_claim && !row.claimed)) return 'unknown';
  if (!['reserved','confirmed','late','arrived'].includes(row.status)) return 'denied';
  if (row.claimed && !row.own_claim) return 'other';
  if (rights?.canAccompany !== true) return 'denied';
  return row.own_claim ? 'resume' : 'acquire';
}

export function employeeEscortActionAllowed(marker, operation, row, rights, fresh) {
  const decision = employeeEscortDecision(marker,row,rights,fresh);
  if (decision === 'legacy') return true;
  if (operation === 'accompany') return decision === 'acquire';
  if (operation === 'install') return decision === 'resume' && rights?.canInstall === true;
  if (operation === 'cancel-claim' || operation === 'reassignment') return decision === 'resume';
  return false;
}

export const scopeOptions = rights => rights.scopes.map(id => ({id, label: SCOPE_LABELS[id]}));
export const dispositionAvailable = (layout, rights) =>
  (layout === 'tablet-landscape' || layout === 'desktop') && rights.canEditLayout === true;

/* Le serveur doit aussi filtrer la réponse ; le rendu n'est pas un contrôle d'accès. */
function allowedScope(rights, requested = rights?.defaultScope) {
  return rights?.scopes?.includes(requested) &&
    (requested === 'all' || (requested === 'mine' && rights.rankId)) ? requested : null;
}
const matchesRank = (arrival, rights) => Array.isArray(arrival?.rankIds) && arrival.rankIds.includes(rights.rankId);

export function filterArrivals(arrivals, scope, rights) {
  const list = Array.isArray(arrivals) ? arrivals : [];
  const allowed = allowedScope(rights, scope);
  if (!allowed) return {visible: [], hiddenCount: 0};
  if (allowed === 'all') return {visible: list.slice(), hiddenCount: 0};
  const visible = list.filter(a => matchesRank(a, rights));
  return {visible, hiddenCount: rights.scopes.includes('all') ? list.length - visible.length : 0};
}

/* ——— Profils employés ——— */
export function renderProfileCard(profile, {selected = false} = {}) {
  const color = safeColor(profile.rankColor);
  return `<button type="button" class="rmemp-profile" data-rmemp-action="pick-profile" data-profile-id="${esc(profile.id)}" aria-pressed="${selected}">
    <span class="rmemp-avatar" style="--rmemp-rank:${color}" aria-hidden="true">${esc(initials(profile.displayName))}</span>
    <span class="rmemp-profile-text"><b>${esc(profile.displayName)}</b><small>${esc(profile.roleLabel)}${profile.rankName ? ` · Rang ${esc(profile.rankName)}` : ''}</small></span>
  </button>`;
}

export function renderProfilePicker({profiles = [], selectedId = null, title = 'Qui prend le poste ?'} = {}) {
  const items = profiles.map(p => `<li>${renderProfileCard(p, {selected: p.id === selectedId})}</li>`).join('');
  return `<section class="rmemp rmemp-picker" aria-labelledby="rmemp-picker-t">
    <h2 id="rmemp-picker-t" class="rmemp-h">${esc(title)}</h2>
    ${profiles.length ? `<ul class="rmemp-profiles" role="list">${items}</ul>`
      : `<p class="rmemp-empty">${icon('users')}<b>Aucun profil disponible</b><span>Le responsable ajoute les profils depuis la gestion de l’équipe.</span></p>`}
  </section>`;
}

/* ——— Saisie PIN sans persistance locale ———
 * Les chiffres ne vivent que dans la fermeture de createPinEntry : pas de champ <input>
 * (rien pour l'autocomplétion ni le gestionnaire de mots de passe), pas de stockage, pas
 * d'attribut DOM contenant un chiffre. Effacement après envoi, annulation, masquage de la
 * page (pagehide / visibilitychange) ou expiration. La vérification est faite par le serveur
 * via `onSubmit` ; ce module ne connaît ni le bon code ni le nombre d'essais. */
export function createPinEntry({length = 4, onSubmit, onChange} = {}) {
  const size = Math.min(8, Math.max(4, Number(length) || 4));
  let digits = [];
  let busy = false;
  let generation = 0;
  const wipe = () => { digits.fill(0); digits = []; };
  const emit = () => { if (typeof onChange === 'function') onChange(api.snapshot()); };
  const api = {
    get length() { return size; },
    snapshot: () => Object.freeze({filled: digits.length, length: size, complete: digits.length === size, busy}),
    press(d) {
      if (busy || !/^[0-9]$/.test(String(d)) || digits.length >= size) return false;
      digits.push(String(d)); emit();
      if (digits.length === size) api.submit();
      return true;
    },
    erase() { if (busy || !digits.length) return false; digits.pop(); emit(); return true; },
    clear() { generation++; wipe(); emit(); },
    async submit() {
      if (busy || digits.length !== size) return false;
      const attempt = ++generation;
      let pin = digits.join('');
      wipe(); busy = true; emit();
      try { return typeof onSubmit === 'function' ? await onSubmit(pin, () => generation === attempt) : false; }
      catch { return false; }
      finally { pin = null; busy = false; emit(); }
    }
  };
  return api;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'cancel', '0', 'erase'];
export function renderPinPad({profile, length = 4, filled = 0, error = '', busy = false} = {}) {
  const dots = Array.from({length}, (_, i) => `<span class="rmemp-dot" data-on="${i < filled}"></span>`).join('');
  const key = k => k === 'cancel'
    ? `<button type="button" class="rmemp-key rmemp-key-alt" data-rmemp-action="pin-cancel">Annuler</button>`
    : k === 'erase'
      ? `<button type="button" class="rmemp-key rmemp-key-alt" data-rmemp-action="pin-erase" aria-label="Effacer un chiffre">${icon('del')}</button>`
      : `<button type="button" class="rmemp-key" data-rmemp-action="pin-digit" data-digit="${k}">${k}</button>`;
  return `<section class="rmemp rmemp-pin" aria-labelledby="rmemp-pin-t" data-busy="${busy}">
    ${profile ? `<div class="rmemp-pin-who"><span class="rmemp-avatar" style="--rmemp-rank:${safeColor(profile.rankColor)}" aria-hidden="true">${esc(initials(profile.displayName))}</span><span><b>${esc(profile.displayName)}</b><small>${esc(profile.roleLabel)}</small></span></div>` : ''}
    <h2 id="rmemp-pin-t" class="rmemp-h">Code personnel</h2>
    <div class="rmemp-dots" role="img" aria-label="${filled} chiffre${filled > 1 ? 's' : ''} saisi${filled > 1 ? 's' : ''} sur ${length}">${dots}</div>
    <p class="rmemp-pin-msg" role="${error ? 'alert' : 'status'}" aria-live="polite">${error ? `${icon('alert')}${esc(error)}` : busy ? 'Vérification…' : 'Le code n’est jamais enregistré sur cet appareil.'}</p>
    <div class="rmemp-keys" role="group" aria-label="Pavé numérique">${KEYS.map(key).join('')}</div>
  </section>`;
}

/* Liaison DOM du pavé : toucher, souris et clavier physique (chiffres, Retour arrière, Échap). */
export function mountPinPad(host, {profile, length = 4, verify, onCancel, onSuccess} = {}) {
  const doc = host.ownerDocument, win = doc.defaultView;
  let error = '';
  let alive = true;
  const entry = createPinEntry({
    length,
    onChange: s => paint(s),
    onSubmit: async (pin, isCurrent) => {
      error = '';
      let result;
      try {
        result = typeof verify === 'function' ? await verify(pin, isCurrent) : {ok: false};
      } catch {
        if (alive && isCurrent()) error = 'Vérification indisponible. Réessayez.';
        return false;
      } finally { pin = null; }
      if (!alive || !isCurrent()) return false;
      if (result?.ok === true) { teardown(); if (onSuccess) onSuccess(result); return true; }
      error = 'Code incorrect. Réessayez.';
      return false;
    }
  });
  const paint = s => {
    if (!alive) return;
    host.innerHTML = renderPinPad({profile, length: s.length, filled: s.filled, error, busy: s.busy});
    if (doc.activeElement === doc.body || !host.contains(doc.activeElement)) host.querySelector('.rmemp-keys button')?.focus({preventScroll: true});
  };
  const onClick = e => {
    const b = e.target.closest('[data-rmemp-action]');
    if (!b || !host.contains(b)) return;
    const a = b.dataset.rmempAction;
    if (a === 'pin-digit') { error = ''; entry.press(b.dataset.digit); }
    else if (a === 'pin-erase') entry.erase();
    else if (a === 'pin-cancel') { teardown(); if (onCancel) onCancel(); }
    const same = host.querySelector(`[data-rmemp-action="${a}"]${a === 'pin-digit' ? `[data-digit="${b.dataset.digit}"]` : ''}`);
    same?.focus({preventScroll: true});
  };
  const onKey = e => {
    if (/^[0-9]$/.test(e.key)) { error = ''; entry.press(e.key); e.preventDefault(); }
    else if (e.key === 'Backspace') { entry.erase(); e.preventDefault(); }
    else if (e.key === 'Escape') { teardown(); if (onCancel) onCancel(); }
  };
  const onHide = () => { if (doc.visibilityState !== 'visible') entry.clear(); };
  const onPageHide = () => entry.clear();
  host.addEventListener('click', onClick);
  host.addEventListener('keydown', onKey);
  doc.addEventListener('visibilitychange', onHide);
  win.addEventListener('pagehide', onPageHide);
  function teardown() {
    alive = false;
    entry.clear();
    host.removeEventListener('click', onClick);
    host.removeEventListener('keydown', onKey);
    doc.removeEventListener('visibilitychange', onHide);
    win.removeEventListener('pagehide', onPageHide);
  }
  paint(entry.snapshot());
  return {entry, destroy: teardown};
}

/* ——— Filtre Mon rang / Tout ——— */
export function renderScopeFilter(rights, current) {
  const opts = scopeOptions(rights);
  if (!opts.length) return '';
  if (opts.length < 2) {
    const only = opts[0] && opts[0].id === 'mine' ? `Rang ${esc(rights.rankName)}` : 'Tout le service';
    return `<span class="rmemp-scope-static">${only}</span>`;
  }
  return `<div class="rmemp-scope" role="group" aria-label="Arrivées affichées">${opts.map(o =>
    `<button type="button" data-rmemp-action="scope" data-scope="${o.id}" aria-pressed="${o.id === current}">${o.id === 'mine' ? `<span class="rmemp-rankdot" style="--rmemp-rank:${rights.rankColor}" aria-hidden="true"></span>` : ''}${o.label}</button>`).join('')}</div>`;
}

/* ——— Arrivées ——— */
const STATE_CHIP = {
  arrived: ['a', 'walk', 'Arrivé · non installé'],
  expected: ['w', 'clock', 'Attendu'],
  waiting: ['c', 'clock', 'En attente · pas de table']
};
export function renderArrivalCard(a, rights, {selected = false} = {}) {
  const [cls, ic, label] = STATE_CHIP[a.state] || STATE_CHIP.expected;
  const origin = a.origin === 'hotel'
    ? `<span class="rmemp-chip h">${icon('bed')}Hôtel${a.room ? ` · Ch. ${esc(a.room)}` : ''}</span>`
    : `<span class="rmemp-chip w">${icon('door')}Extérieur</span>`;
  let action = '';
  if (a.escortDecision === 'unknown') action = `<p class="rmemp-claim" role="status">${icon('lock')}Prise en charge à vérifier.</p>`;
  else if (a.escortDecision === 'other') action = `<p class="rmemp-claim">${icon('lock')}Un autre poste accompagne ce client.</p>`;
  else if (a.escortDecision === 'resume' && rights.canAccompany === true) action = `<button type="button" class="rmemp-btn p" data-rmemp-action="resume-accompany" data-arrival-id="${esc(a.id)}">${icon('walk')}Reprendre l’accompagnement</button>`;
  else if (a.claimedBy) action = `<p class="rmemp-claim">${icon('lock')}${esc(a.claimedBy)} l’accompagne${a.claimPost ? ` · ${esc(a.claimPost)}` : ''}</p>`;
  else if (rights.canAccompany === true && (a.escortDecision === undefined || a.escortDecision === 'legacy' || a.escortDecision === 'acquire')) action = `<button type="button" class="rmemp-btn p" data-rmemp-action="accompany" data-arrival-id="${esc(a.id)}">${icon('walk')}${a.escortDecision === 'acquire' ? 'Je l’accompagne' : a.state === 'expected' ? 'Il est là · Je l’accompagne' : 'Je l’accompagne'}</button>`;
  return `<article class="rmemp-arr" aria-current="${selected}" aria-label="${esc(a.name)}, ${Number(a.pax) || 0} personnes, ${esc(a.time)}">
    <div class="rmemp-l1"><span class="rmemp-nm">${esc(a.name)}</span><span class="rmemp-t">${esc(a.time)}</span></div>
    <div class="rmemp-meta"><span class="rmemp-chip ${cls}">${icon(ic)}${label}</span>${a.walkIn ? `<span class="rmemp-chip w">${icon('walk')}Passage · sans réservation</span>` : a.assignedOnly ? '' : `<span class="rmemp-chip c">Confirmée · table à attribuer</span>`}</div>
    <div class="rmemp-meta"><span>${icon('users')}${Number(a.pax) || 0} pers.</span>${origin}${a.allergy ? `<span class="rmemp-chip al">${icon('alert')}${esc(a.allergy)}</span>` : ''}${a.note ? `<span>${esc(a.note)}</span>` : ''}</div>
    ${action}</article>`;
}

export function renderArrivalsPanel({arrivals = [], rights, scope, selectedId = null} = {}) {
  if (!allowedScope(rights, scope)) return '<p class="rmemp-empty" role="status">Arrivées indisponibles pour ce poste.</p>';
  const {visible, hiddenCount} = filterArrivals(arrivals, scope, rights);
  let body = '';
  if (rights.canWalkIn) body += `<button type="button" class="rmemp-walkin" data-rmemp-action="walk-in">${icon('walk')}<span>Passage sans réservation<small>Client qui n’a pas réservé : trouver une table maintenant</small></span></button>`;
  if (rights.readOnly) body += `<div class="rmemp-alert i" role="note">${icon('lock')}<div><b>Consultation${rights.roleLabel ? ` · ${esc(rights.roleLabel)}` : ''}</b>Vous voyez les arrivées et le plan. L’accompagnement et l’installation se font depuis un poste autorisé.</div></div>`;
  body += visible.length
    ? `<ul class="rmemp-list" role="list" aria-label="Arrivées">${visible.map(a => `<li>${renderArrivalCard(a, rights, {selected: a.id === selectedId})}</li>`).join('')}</ul>`
    : `<p class="rmemp-empty">${icon('check')}<b>Aucune arrivée en attente</b><span>Tous les clients arrivés sont installés.</span></p>`;
  if (hiddenCount > 0) body += `<button type="button" class="rmemp-more" data-rmemp-action="scope" data-scope="all">${hiddenCount} autre${hiddenCount > 1 ? 's' : ''} arrivée${hiddenCount > 1 ? 's' : ''} hors de votre rang · voir Tout</button>`;
  return `<section class="rmemp-panel" aria-labelledby="rmemp-arr-t">
    <header class="rmemp-panel-h"><h2 id="rmemp-arr-t">${icon('users')}Arrivées</h2><small>${visible.length} à installer</small></header>
    <div class="rmemp-panel-b">${body}</div></section>`;
}

/* Je l'accompagne : client, verrou d'accompagnement, deux propositions (radiogroup), Installer. */
export function renderAccompanyPanel({arrival, rights, scope, choice = null, error = null, extraAction = ''} = {}) {
  // Le serveur reste responsable du rang des propositions renvoyées.
  const allowed = allowedScope(rights, scope);
  if (!allowed || (allowed === 'mine' && !matchesRank(arrival, rights)) ||
    !(arrival?.walkIn ? rights.canWalkIn : rights.canAccompany) ||
    (arrival?.escortDecision !== undefined && !['legacy','resume'].includes(arrival.escortDecision))) {
    return '<p class="rmemp-empty" role="status">Accompagnement indisponible pour ce poste.</p>';
  }
  const a = arrival || {};
  const recs = Array.isArray(a.proposals) ? a.proposals.slice(0, 2) : [];
  const chosen = choice || (recs[0] && recs[0].tableId) || null;
  let body = `<button type="button" class="rmemp-btn ghost" data-rmemp-action="accompany-cancel">${icon('back')}${a.escortDecision === 'resume' ? 'Annuler la prise en charge' : a.walkIn ? 'Modifier le passage' : 'Retour aux arrivées'}</button>
    <div class="rmemp-guest"><span class="rmemp-nm">${esc(a.name)}</span><span class="rmemp-sub">${Number(a.pax) || 0} pers. · ${esc(a.time)}</span>
    <p class="rmemp-claim">${icon('walk')}${esc(rights.displayName || 'Vous')} l’accompagne · les autres postes le voient</p></div>`;
  if (error) body += `<div class="rmemp-alert e" role="alert">${icon('alert')}<div><b>${esc(error.title)}</b>${esc(error.text)}</div></div>`;
  if (!recs.length) {
    body += `<p class="rmemp-empty">${icon('map')}<b>Aucune table compatible libre</b><span>Aucune installation forcée.</span></p>
      ${a.next ? `<div class="rmemp-alert w">${icon('clock')}<div><b>Prochaine possibilité</b>${esc(a.next)} (indicatif)</div></div>` : ''}`;
  } else {
    body += `<h3 class="rmemp-h3" id="rmemp-recs-t">Propositions</h3><div class="rmemp-recs" role="radiogroup" aria-labelledby="rmemp-recs-t">${recs.map((r, i) =>
      `<button type="button" role="radio" class="rmemp-rec" data-rmemp-action="choose" data-table-id="${esc(r.tableId)}" aria-checked="${r.tableId === chosen}" tabindex="${r.tableId === chosen ? 0 : -1}"><i aria-hidden="true">${i + 1}</i><span><b>${esc(r.label || r.tableId)}</b><small>${esc(r.detail || '')}</small></span>${icon('check')}</button>`).join('')}</div>
      ${a.assignedOnly ? '' : `<button type="button" class="rmemp-btn ghost" data-rmemp-action="pick-on-plan">${icon('map')}Autre table sur le plan</button>`}`;
    body += extraAction;
    const label = (recs.find(r => r.tableId === chosen) || {label: chosen}).label || chosen;
    body += rights.canInstall
      ? `<button type="button" class="rmemp-btn p big" data-rmemp-action="install" data-table-id="${esc(chosen)}">${icon('check')}Installer à ${esc(label)}</button>`
      : `<p class="rmemp-alert i" role="note">${icon('lock')}<span>L’installation est faite par un poste autorisé.</span></p>`;
  }
  return `<section class="rmemp-panel" aria-labelledby="rmemp-acc-t">
    <header class="rmemp-panel-h"><h2 id="rmemp-acc-t">${icon('walk')}J’accompagne</h2><small>${recs.length ? `${recs.length} proposition${recs.length > 1 ? 's' : ''}` : 'aucun choix'}</small></header>
    <div class="rmemp-panel-b">${body}</div></section>`;
}

/* ——— Plein écran Service ———
 * Coquille commune téléphone / tablette portrait / tablette paysage / ordinateur. Le plan
 * (Live Floor) est injecté par l'appelant dans `.rmemp-plan` ; la coquille ne change ni les
 * menus ni les règles de Passage, Live Floor et Coup de feu. */
export function renderServiceShell({layout = 'desktop', rights, scope, serviceLabel = 'Service', serviceTime = '', panelHtml = '', planHtml = '', navigationHtml = '', allowExit = true} = {}) {
  const allowed = allowedScope(rights, scope);
  const dispo = allowed && dispositionAvailable(layout, rights);
  return `<section class="rmemp rmemp-service" data-layout="${esc(layout)}" aria-label="Service plein écran">
    <header class="rmemp-top">
      <div class="rmemp-svc"><small>${esc(serviceTime)}</small><strong>${esc(serviceLabel)}</strong></div>
      <button type="button" class="rmemp-who" data-rmemp-action="switch-user" aria-label="Changer d’utilisateur · ${esc(rights.displayName || 'poste')}">
        <span class="rmemp-avatar" style="--rmemp-rank:${rights.rankColor || '#e9b872'}" aria-hidden="true">${esc(initials(rights.displayName))}</span>
        <span class="rmemp-who-t"><b>${esc(rights.displayName)}</b><small>${esc(rights.roleLabel)}</small></span>${icon('switch')}</button>
      ${renderScopeFilter(rights, scope)}
      ${navigationHtml}<span class="rmemp-sp"></span>
      ${dispo ? `<button type="button" class="rmemp-btn" data-rmemp-action="disposition">${icon('layout')}Disposition</button>` : ''}
      ${allowExit ? `<button type="button" class="rmemp-btn" data-rmemp-action="exit-fullscreen" aria-label="Quitter le plein écran">${icon('min')}<span class="rmemp-hide-s">Quitter</span></button>` : ''}
    </header>
    <div class="rmemp-body">
      <div class="rmemp-plan" role="region" aria-label="Plan de salle">${allowed ? planHtml : ''}</div>
      <aside class="rmemp-side" aria-label="Arrivées">${allowed ? panelHtml : ''}</aside>
    </div>
  </section>`;
}

/* Suivi du support (redimensionnement, rotation). Renvoie une fonction d'arrêt. */
export function watchLayout(win, onLayout) {
  const read = () => onLayout(layoutForViewport({width: win.innerWidth, height: win.innerHeight, finePointer: win.matchMedia('(pointer:fine)').matches}));
  win.addEventListener('resize', read);
  read();
  return () => win.removeEventListener('resize', read);
}

/* Délégation d'événements : `handlers[action](element, event)`. Flèches dans les radiogroups. */
export function bindEmployeeUI(root, handlers = {}) {
  const onClick = e => {
    const el = e.target.closest('[data-rmemp-action]');
    if (!el || !root.contains(el)) return;
    const fn = handlers[el.dataset.rmempAction];
    if (typeof fn === 'function') fn(el, e);
  };
  const onKey = e => {
    const radio = e.target.closest('[role="radio"]');
    if (!radio || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const group = [...radio.closest('[role="radiogroup"]').querySelectorAll('[role="radio"]')];
    const next = group[(group.indexOf(radio) + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : group.length - 1)) % group.length];
    e.preventDefault();
    next.click();
  };
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKey);
  return () => { root.removeEventListener('click', onClick); root.removeEventListener('keydown', onKey); };
}
