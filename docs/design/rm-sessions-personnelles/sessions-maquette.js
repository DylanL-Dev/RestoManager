'use strict';
/* RM-RELEASE-05-SESSIONS-UX — maquette interactive des sessions personnelles (ouverture du poste).
 *
 * Maquette uniquement : aucune authentification, aucun SQL, aucun appel réseau, aucun stockage.
 * Toutes les données ci-dessous sont fictives. La vérification du PIN est SIMULÉE ici ;
 * dans le produit elle reste côté serveur (limitation d'essais, journal, verrouillage).
 * Les chiffres saisis vivent seulement dans la variable `pinBuffer` et sont effacés à chaque
 * envoi, annulation, changement d'écran et masquage de page (même règle que #350). */
(function () {
  const DEMO_PIN = '2580';            // fictif, affiché dans les commandes de la maquette
  const MAX_TRIES = 3;                // au 3e échec : profil verrouillé temporairement
  const LOCK_SECONDS = 30;            // durée raccourcie pour la démonstration

  /* ——— Données fictives ——— */
  const RANKS = {
    r1: { name: 'Rang 1', color: '#e9b872', tables: ['T1', 'T2', 'T3', 'T4'] },
    r2: { name: 'Rang 2', color: '#8fd1c1', tables: ['T5', 'T6', 'T7'] },
    r3: { name: 'Rang 3', color: '#c9b6ee', tables: ['T8', 'T9', 'T10'] }
  };
  const ESTABLISHMENTS = {
    A: {
      name: 'Hôtel Les Tilleuls', short: 'Les Tilleuls', station: 'Tablette salle · Comptoir',
      profiles: [
        { id: 'lea', name: 'Léa Marchand', role: 'server', roleLabel: 'Serveuse', rank: 'r1', space: 'restaurant' },
        { id: 'hugo', name: 'Hugo Ferrand', role: 'server', roleLabel: 'Serveur', rank: 'r2', space: 'restaurant' },
        { id: 'nora', name: 'Nora Vasseur', role: 'server', roleLabel: 'Serveuse', rank: 'r3', space: 'restaurant' },
        { id: 'ines', name: 'Inès Carpentier', role: 'host', roleLabel: 'Accueil Restaurant', rank: null, space: 'restaurant' },
        { id: 'sarah', name: 'Sarah Lemoine', role: 'reception', roleLabel: 'Réceptionniste', rank: null, space: 'reception' },
        { id: 'malik', name: 'Malik Benali', role: 'reception', roleLabel: 'Réception de nuit', rank: null, space: 'reception' }
      ]
    },
    B: {
      name: 'Brasserie du Port', short: 'Brasserie du Port', station: 'Poste bar',
      profiles: [
        { id: 'yann', name: 'Yann Kerbrat', role: 'server', roleLabel: 'Serveur', rank: 'r1', space: 'restaurant' },
        { id: 'chloe', name: 'Chloé Daniel', role: 'host', roleLabel: 'Accueil Restaurant', rank: null, space: 'restaurant' }
      ]
    }
  };
  const TABLES = [
    { id: 'T1', rank: 'r1', seats: 2, state: 'busy', guest: 'Durand ×2' },
    { id: 'T2', rank: 'r1', seats: 4, state: 'free' },
    { id: 'T3', rank: 'r1', seats: 4, state: 'clear' },
    { id: 'T4', rank: 'r1', seats: 6, state: 'free' },
    { id: 'T5', rank: 'r2', seats: 2, state: 'busy', guest: 'Ch. 214 ×2' },
    { id: 'T6', rank: 'r2', seats: 4, state: 'free' },
    { id: 'T7', rank: 'r2', seats: 4, state: 'busy', guest: 'Morel ×3' },
    { id: 'T8', rank: 'r3', seats: 2, state: 'free' },
    { id: 'T9', rank: 'r3', seats: 4, state: 'clear' },
    { id: 'T10', rank: 'r3', seats: 8, state: 'free' }
  ];
  const ARRIVALS = [
    { time: '12:30', name: 'Famille Roussel', pax: 4, rank: 'r1', origin: 'Extérieur' },
    { time: '12:45', name: 'Ch. 118 · Petit', pax: 2, rank: 'r2', origin: 'Hôtel' },
    { time: '13:00', name: 'Groupe Atelier', pax: 7, rank: 'r3', origin: 'Extérieur' }
  ];
  const HOTEL_ARRIVALS = [
    { time: '15:00', name: 'M. et Mme Petit', room: '118', note: 'Déjeuner réservé 12:45' },
    { time: '16:30', name: 'Mme Okafor', room: '207', note: 'Arrivée tardive possible' }
  ];
  const STATE_LABEL = { free: 'Libre', busy: 'Occupée', clear: 'À débarrasser' };

  /* ——— État de la maquette (mémoire seulement) ——— */
  const initial = () => ({
    station: 'A', online: true, screen: 'home', space: 'restaurant',
    profileId: null, tries: {}, lockedUntil: {}, session: null, adminPurpose: null,
    lastSync: '12:41', scope: 'mine'
  });
  let S = initial();
  let pinBuffer = '';
  let pinError = '';
  let lastFocus = null;

  const $ = (sel, root = document) => root.querySelector(sel);
  const app = () => $('#app');
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ic(name) {
    const L = window.lucide;
    const svg = L && L.createIcon ? L.createIcon(name, { className: 'rmemp-i' }) : null;
    return svg ? svg.outerHTML : '<span class="rmemp-i" aria-hidden="true"></span>';
  }
  const est = () => ESTABLISHMENTS[S.station] || null;
  const profile = (id) => (est() ? est().profiles.find((p) => p.id === id) : null);
  const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const rankColor = (p) => (p && p.rank ? RANKS[p.rank].color : (p && p.role === 'reception' ? '#9fd8e6' : '#b9d98a'));
  const now = () => Date.now();
  const lockLeft = (id) => Math.max(0, Math.ceil(((S.lockedUntil[id] || 0) - now()) / 1000));
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  function clearPin() { pinBuffer = ''; }
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.dataset.on = 'true';
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.dataset.on = 'false'; t.textContent = ''; }, 3200);
  }
  function go(screen, opts = {}) {
    if (screen !== 'pin' && screen !== 'locked') clearPin();
    if (!opts.keepError) pinError = '';
    S.screen = screen; render(true);
  }

  /* ——— Gabarits communs ——— */
  function topbar() {
    const e = est();
    const net = S.online
      ? `<span class="rmss-net ok">${ic('wifi')}<span>En ligne</span></span>`
      : `<span class="rmss-net off">${ic('wifi-off')}<span>Hors ligne</span></span>`;
    const where = e
      ? `<span class="rmss-where"><b>${esc(e.name)}</b><small>${ic('monitor')}${esc(e.station)}</small></span>`
      : `<span class="rmss-where"><b>Poste sans établissement</b><small>${ic('monitor')}Navigateur non reconnu</small></span>`;
    let who = '';
    if (S.session && (S.screen === 'session')) {
      const p = S.session.admin ? null : profile(S.session.id);
      who = `<div class="rmss-sessbar" role="group" aria-label="Session en cours">
        ${S.session.admin
          ? `<span class="rmss-who">${ic('shield-check')}<span><b>Administration</b><small>compte protégé</small></span></span>`
          : `<span class="rmss-who"><span class="rmemp-avatar" style="--rmemp-rank:${rankColor(p)}" aria-hidden="true">${esc(initials(p.name))}</span><span><b>${esc(p.name)}</b><small>${esc(p.roleLabel)}${p.rank ? ' · ' + esc(RANKS[p.rank].name) : ''}</small></span></span>`}
        ${S.session.admin
          ? `<button type="button" class="rmemp-btn" data-act="admin-exit">${ic('log-out')}<span>Quitter l’administration</span></button>`
          : `<button type="button" class="rmemp-btn" data-act="lock" aria-keyshortcuts="Alt+V">${ic('lock-keyhole')}<span>Verrouiller</span></button>
             <button type="button" class="rmemp-btn" data-act="switch">${ic('users')}<span>Changer d’utilisateur</span></button>`}
      </div>`;
    }
    return `<header class="rmss-top">
      <span class="rmss-brand">${ic('utensils-crossed')}<span>RestoManager</span></span>
      ${where}${net}
      ${who}
    </header>
    ${S.online ? '' : `<p class="rmemp-alert w rmss-offline" role="status">${ic('wifi-off')}<span><b>Connexion perdue · dernière synchronisation ${esc(S.lastSync)}</b>Consultation seulement : aucune action n’est envoyée, aucun PIN ne peut être vérifié. Le poste reprend seul au retour du réseau.</span></p>`}`;
  }

  /* ——— Écran : poste non associé / révoqué ——— */
  function viewUnpaired() {
    const revoked = S.station === 'revoked';
    return `<section class="rmss-card rmss-narrow" aria-labelledby="h1">
      <span class="rmss-badge ${revoked ? 'err' : 'info'}">${ic(revoked ? 'user-x' : 'link-2')}${revoked ? 'Association révoquée' : 'Poste à associer'}</span>
      <h1 id="h1" class="rmss-h1" tabindex="-1">${revoked ? 'Ce poste n’est plus autorisé' : 'Ce poste n’est pas encore associé'}</h1>
      <p class="rmss-lead">${revoked
        ? 'Un responsable a retiré ce poste dans Gestion › Postes. Les profils et le service ne sont plus affichés ici.'
        : 'Pour des raisons de confidentialité, aucun profil n’est affiché tant qu’un responsable n’a pas associé ce poste à son établissement.'}</p>
      <div class="rmss-code" aria-label="Code d’association du poste">
        <small>Code d’association (fictif)</small><b>TLS · 4827</b>
      </div>
      <ol class="rmss-steps">
        <li>Un responsable ouvre <b>Gestion › Postes</b> sur ce poste ou un autre.</li>
        <li>Il s’identifie avec l’<b>accès administrateur protégé</b> (jamais un PIN).</li>
        <li>Il choisit l’établissement, le nom du poste et les espaces autorisés.</li>
      </ol>
      <button type="button" class="rmemp-btn p" data-act="admin" data-purpose="pair" ${S.online ? '' : 'disabled'}>${ic('shield-check')}<span>Associer ce poste</span></button>
      ${S.online ? '' : '<p class="rmss-hint">Association impossible hors connexion.</p>'}
    </section>`;
  }

  /* ——— Écran commun : choix de l'espace puis du profil ——— */
  const SPACES = [
    { id: 'restaurant', label: 'Restaurant', icon: 'utensils' },
    { id: 'reception', label: 'Réception', icon: 'hotel' },
    { id: 'admin', label: 'Administration', icon: 'shield-check' }
  ];
  function viewHome() {
    const e = est();
    const tabs = SPACES.map((sp) => `<button type="button" role="tab" id="tab-${sp.id}" aria-controls="panel" aria-selected="${S.space === sp.id}" tabindex="${S.space === sp.id ? 0 : -1}" data-act="space" data-space="${sp.id}">${ic(sp.icon)}<span>${sp.label}</span></button>`).join('');
    let panel;
    if (S.space === 'admin') {
      panel = `<div class="rmss-admin-card">
        <span class="rmss-shield">${ic('lock-keyhole')}</span>
        <div><h2 class="rmemp-h">Accès protégé existant</h2>
        <p>L’administration (Gestion, profils, postes, réglages) s’ouvre uniquement avec l’identifiant et le mot de passe du compte responsable. <b>Un PIN employé n’ouvre jamais ces droits.</b></p></div>
        <button type="button" class="rmemp-btn p" data-act="admin" data-purpose="admin" ${S.online ? '' : 'disabled'}>${ic('log-in')}<span>Ouvrir l’accès administrateur</span></button>
        ${S.online ? '' : '<p class="rmss-hint">Indisponible hors connexion.</p>'}
      </div>`;
    } else {
      const list = e.profiles.filter((p) => p.space === S.space);
      panel = list.length ? `<ul class="rmemp-profiles rmss-profiles" aria-label="Profils ${S.space === 'restaurant' ? 'Restaurant' : 'Réception'}">${list.map((p) => {
        const left = lockLeft(p.id);
        const sub = p.rank ? `${p.roleLabel} · ${RANKS[p.rank].name}` : (p.role === 'host' ? `${p.roleLabel} · tout l’établissement` : p.roleLabel);
        return `<li><button type="button" class="rmemp-profile rmss-profile" data-act="pick" data-id="${p.id}" ${left ? 'aria-disabled="true"' : ''} aria-describedby="${left ? 'lk-' + p.id : ''}">
          <span class="rmemp-avatar" style="--rmemp-rank:${rankColor(p)}" aria-hidden="true">${esc(initials(p.name))}</span>
          <span class="rmemp-profile-text"><b>${esc(p.name)}</b><small>${esc(sub)}</small>
          ${left ? `<span id="lk-${p.id}" class="rmemp-chip al">${ic('lock-keyhole')}Verrouillé · ${fmt(left)}</span>` : ''}</span>
          ${ic('chevron-right')}
        </button></li>`;
      }).join('')}</ul>` : `<p class="rmss-hint">Aucun profil ${S.space === 'reception' ? 'Réception' : 'Restaurant'} configuré pour ce poste.</p>`;
      panel += `<p class="rmss-foot">${ic('info')}<span>Profils configurés dans <b>Gestion › Équipe</b> pour <b>${esc(e.name)}</b>. Ils ne s’affichent que sur les postes associés à cet établissement.</span></p>`;
    }
    return `<section class="rmss-home" aria-labelledby="h1">
      <div class="rmss-home-head">
        <h1 id="h1" class="rmss-h1" tabindex="-1">Qui prend le service ?</h1>
        <p class="rmss-lead">Choisissez votre espace puis votre profil.</p>
      </div>
      <div class="rmss-tabs" role="tablist" aria-label="Espace">${tabs}</div>
      <div id="panel" role="tabpanel" aria-labelledby="tab-${S.space}" class="rmss-panel">${panel}</div>
    </section>`;
  }

  /* ——— PIN (saisie, erreur, verrouillage) ——— */
  function pinPad({ title, intro, cancelLabel, cancelAct }) {
    const p = profile(S.profileId);
    const left = lockLeft(p.id);
    const disabled = !S.online || left > 0;
    const dots = Array.from({ length: 4 }, (_, i) => `<span class="rmemp-dot" data-on="${i < pinBuffer.length}"></span>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => `<button type="button" class="rmemp-key" data-act="digit" data-d="${d}" ${disabled ? 'disabled' : ''}>${d}</button>`).join('');
    let msg = `<p class="rmemp-pin-msg" id="pinMsg" aria-live="polite">${pinBuffer.length} chiffre${pinBuffer.length > 1 ? 's' : ''} saisi${pinBuffer.length > 1 ? 's' : ''} sur 4</p>`;
    if (left) msg = `<p class="rmemp-pin-msg" id="pinMsg" role="alert">${ic('lock-keyhole')}<span>Trop d’essais. Profil verrouillé ${fmt(left)}. Un responsable peut le débloquer dans Gestion.</span></p>`;
    else if (!S.online) msg = `<p class="rmemp-pin-msg" id="pinMsg" role="alert">${ic('wifi-off')}<span>Vérification impossible hors connexion.</span></p>`;
    else if (pinError) msg = `<p class="rmemp-pin-msg" id="pinMsg" role="alert">${ic('circle-exclamation-point')}<span>${esc(pinError)}</span></p>`;
    return `<section class="rmemp-pin rmss-pin ${pinError && !left ? 'rmss-shake' : ''}" aria-labelledby="h1">
      <div class="rmemp-pin-who"><span class="rmemp-avatar" style="--rmemp-rank:${rankColor(p)}" aria-hidden="true">${esc(initials(p.name))}</span>
        <span><b>${esc(p.name)}</b><small>${esc(p.roleLabel)}${p.rank ? ' · ' + esc(RANKS[p.rank].name) : ''}</small></span></div>
      <h1 id="h1" class="rmss-h1 rmss-h1-sm" tabindex="-1">${esc(title)}</h1>
      <p class="rmss-hint">${esc(intro)}</p>
      <div class="rmemp-dots" role="img" aria-label="${pinBuffer.length} chiffres saisis sur 4">${dots}</div>
      ${msg}
      <div class="rmemp-keys" role="group" aria-label="Clavier du code PIN" aria-describedby="pinMsg">${keys}
        <button type="button" class="rmemp-key rmemp-key-alt" data-act="${cancelAct}">${esc(cancelLabel)}</button>
        <button type="button" class="rmemp-key" data-act="digit" data-d="0" ${disabled ? 'disabled' : ''}>0</button>
        <button type="button" class="rmemp-key rmemp-key-alt" data-act="erase" aria-label="Effacer le dernier chiffre" ${disabled || !pinBuffer ? 'disabled' : ''}>${ic('arrow-left')}</button>
      </div>
      <p class="rmss-kbd">Clavier : chiffres · Retour arrière · Échap</p>
    </section>`;
  }
  function viewPin() {
    return `<div class="rmss-center">${pinPad({ title: 'Code PIN', intro: 'Code personnel à 4 chiffres, valable sur ce poste associé.', cancelLabel: 'Retour', cancelAct: 'back' })}</div>`;
  }
  function viewLocked() {
    const p = profile(S.session.id);
    return `<div class="rmss-center rmss-locked">
      <p class="rmss-badge warn">${ic('lock-keyhole')}Session verrouillée · service en pause pour ${esc(p.name.split(' ')[0])}</p>
      ${pinPad({ title: 'Déverrouiller', intro: 'Saisissez votre PIN pour reprendre où vous en étiez.', cancelLabel: 'Changer', cancelAct: 'switch' })}
    </div>`;
  }

  /* ——— Accès administrateur protégé (existant) ——— */
  function viewAdminLogin() {
    const pairing = S.adminPurpose === 'pair';
    return `<section class="rmss-card rmss-narrow" aria-labelledby="h1">
      <span class="rmss-badge info">${ic('shield-check')}Accès protégé existant</span>
      <h1 id="h1" class="rmss-h1" tabindex="-1">${pairing ? 'Associer ce poste' : 'Administration'}</h1>
      <p class="rmss-lead">Identifiant et mot de passe du compte responsable. Le PIN employé n’est pas accepté ici.</p>
      <form class="rmss-form" data-form="admin" novalidate>
        <label>Identifiant<input name="id" type="text" autocomplete="off" inputmode="email" placeholder="responsable@exemple.test" required></label>
        <label>Mot de passe<input name="pw" type="password" autocomplete="off" required></label>
        <p class="rmss-form-err" id="adminErr" role="alert" hidden></p>
        <div class="rmss-row">
          <button type="button" class="rmemp-btn" data-act="home">${ic('arrow-left')}<span>Retour au choix</span></button>
          <button type="submit" class="rmemp-btn p" ${S.online ? '' : 'disabled'}>${ic('log-in')}<span>Se connecter</span></button>
        </div>
        ${S.online ? '' : '<p class="rmss-hint">Connexion impossible hors ligne.</p>'}
      </form>
    </section>`;
  }
  function viewPairConfig() {
    return `<section class="rmss-card rmss-narrow" aria-labelledby="h1">
      <span class="rmss-badge ok">${ic('shield-check')}Responsable identifié (fictif)</span>
      <h1 id="h1" class="rmss-h1" tabindex="-1">Associer le poste TLS · 4827</h1>
      <form class="rmss-form" data-form="pair">
        <fieldset><legend>Établissement</legend>
          <label class="rmss-radio"><input type="radio" name="est" value="A" checked> Hôtel Les Tilleuls</label>
          <label class="rmss-radio"><input type="radio" name="est" value="B"> Brasserie du Port</label>
        </fieldset>
        <label>Nom du poste<input name="name" type="text" autocomplete="off" value="Tablette salle · Comptoir"></label>
        <fieldset><legend>Espaces proposés sur ce poste</legend>
          <label class="rmss-radio"><input type="checkbox" checked disabled> Restaurant</label>
          <label class="rmss-radio"><input type="checkbox" checked disabled> Réception</label>
          <label class="rmss-radio"><input type="checkbox" checked disabled> Administration (accès protégé)</label>
        </fieldset>
        <div class="rmss-row">
          <button type="button" class="rmemp-btn" data-act="home">${ic('x')}<span>Annuler</span></button>
          <button type="submit" class="rmemp-btn p">${ic('link-2')}<span>Associer le poste</span></button>
        </div>
      </form>
    </section>`;
  }

  /* ——— Sessions par rôle ——— */
  function tableCard(t, canAct) {
    const r = RANKS[t.rank];
    const act = !canAct ? '' : t.state === 'free'
      ? `<button type="button" class="rmemp-btn" data-act="table" data-t="${t.id}" data-do="Installer" ${S.online ? '' : 'disabled'}>Installer</button>`
      : t.state === 'clear'
        ? `<button type="button" class="rmemp-btn" data-act="table" data-t="${t.id}" data-do="Libérer" ${S.online ? '' : 'disabled'}>Libérer</button>`
        : `<button type="button" class="rmemp-btn" data-act="table" data-t="${t.id}" data-do="Ouvrir" ${S.online ? '' : 'disabled'}>Fiche</button>`;
    return `<li class="rmss-table" data-state="${t.state}">
      <span class="rmss-table-id"><span class="rmemp-rankdot" style="--rmemp-rank:${r.color}" aria-hidden="true"></span>${t.id}</span>
      <span class="rmss-table-st">${STATE_LABEL[t.state]} · ${t.seats} pl.</span>
      ${t.guest ? `<span class="rmss-table-g">${esc(t.guest)}</span>` : ''}
      ${act}
    </li>`;
  }
  function arrivalsList(list, canAct) {
    return `<ul class="rmss-arr">${list.map((a) => `<li>
      <span class="rmss-arr-t">${esc(a.time)}</span>
      <span class="rmss-arr-n"><b>${esc(a.name)}</b><small>${a.pax} pers. · ${esc(a.origin)} · ${esc(RANKS[a.rank].name)}</small></span>
      ${canAct ? `<button type="button" class="rmemp-btn" data-act="table" data-do="Placer" data-t="${esc(a.name)}" ${S.online ? '' : 'disabled'}>Placer</button>` : ''}
    </li>`).join('') || '<li class="rmss-hint">Aucune arrivée pour votre rang.</li>'}</ul>`;
  }
  function viewServer(p) {
    const mine = TABLES.filter((t) => t.rank === p.rank);
    const others = Object.keys(RANKS).filter((k) => k !== p.rank).map((k) => RANKS[k].name).join(' et ');
    return `<div class="rmss-sess">
      <section class="rmss-pane" aria-labelledby="h1">
        <div class="rmss-pane-h"><h1 id="h1" class="rmss-h1 rmss-h1-sm" tabindex="-1">Mon rang · ${esc(RANKS[p.rank].name)}</h1>
          <span class="rmemp-chip a">${ic('user-round')}Mon rang</span></div>
        <ul class="rmss-tables">${mine.map((t) => tableCard(t, true)).join('')}</ul>
        <p class="rmss-foot">${ic('info')}<span>${esc(others)} ne sont pas affichés : votre profil est limité à votre rang. Le filtre « Tout » n’apparaît que si Gestion l’autorise.</span></p>
      </section>
      <section class="rmss-pane" aria-labelledby="hArr">
        <h2 id="hArr" class="rmemp-h3">Arrivées attendues sur mon rang</h2>
        ${arrivalsList(ARRIVALS.filter((a) => a.rank === p.rank), true)}
      </section>
    </div>`;
  }
  function viewHost() {
    const groups = Object.keys(RANKS).map((k) => `<li class="rmss-group"><h3 class="rmemp-h3"><span class="rmemp-rankdot" style="--rmemp-rank:${RANKS[k].color}" aria-hidden="true"></span>${RANKS[k].name}</h3>
      <ul class="rmss-tables">${TABLES.filter((t) => t.rank === k).map((t) => tableCard(t, true)).join('')}</ul></li>`).join('');
    return `<div class="rmss-sess">
      <section class="rmss-pane" aria-labelledby="h1">
        <div class="rmss-pane-h"><h1 id="h1" class="rmss-h1 rmss-h1-sm" tabindex="-1">Salle · tout l’établissement</h1>
          <span class="rmemp-chip h">${ic('layout-grid')}Tous les rangs</span></div>
        <ul class="rmss-groups">${groups}</ul>
      </section>
      <section class="rmss-pane" aria-labelledby="hArr">
        <h2 id="hArr" class="rmemp-h3">Toutes les arrivées · Les Tilleuls</h2>
        ${arrivalsList(ARRIVALS, true)}
        <button type="button" class="rmemp-btn p rmss-wide" data-act="table" data-do="Passage sans réservation" data-t="" ${S.online ? '' : 'disabled'}>${ic('user-plus')}<span>Passage sans réservation</span></button>
      </section>
    </div>`;
  }
  function viewReception() {
    const busy = TABLES.filter((t) => t.state === 'busy').length;
    const free = TABLES.filter((t) => t.state === 'free').length;
    return `<div class="rmss-sess">
      <section class="rmss-pane" aria-labelledby="h1">
        <div class="rmss-pane-h"><h1 id="h1" class="rmss-h1 rmss-h1-sm" tabindex="-1">Réception · arrivées du jour</h1>
          <span class="rmemp-chip h">${ic('hotel')}Réception</span></div>
        <ul class="rmss-arr">${HOTEL_ARRIVALS.map((a) => `<li><span class="rmss-arr-t">${esc(a.time)}</span>
          <span class="rmss-arr-n"><b>${esc(a.name)}</b><small>Chambre ${esc(a.room)} · ${esc(a.note)}</small></span>
          <button type="button" class="rmemp-btn" data-act="table" data-do="Prévenir le restaurant pour" data-t="${esc(a.name)}" ${S.online ? '' : 'disabled'}>${ic('send')}<span>Prévenir le restaurant</span></button></li>`).join('')}</ul>
      </section>
      <section class="rmss-pane" aria-labelledby="hRest">
        <div class="rmss-pane-h"><h2 id="hRest" class="rmemp-h3">Restaurant · consultation</h2><span class="rmemp-chip w">${ic('lock-keyhole')}Lecture seule</span></div>
        <dl class="rmss-kpi"><div><dt>Tables occupées</dt><dd>${busy}</dd></div><div><dt>Tables libres</dt><dd>${free}</dd></div><div><dt>Arrivées hôtel au déjeuner</dt><dd>1</dd></div></dl>
        <p class="rmemp-alert i">${ic('info')}<span><b>Droits Réception distincts</b>Aucune action sur les tables (installer, libérer, placer) depuis un profil Réception. Les demandes passent par « Prévenir le restaurant ».</span></p>
      </section>
    </div>`;
  }
  function viewAdmin() {
    const e = ESTABLISHMENTS.A;
    return `<div class="rmss-sess rmss-sess-1">
      <section class="rmss-pane" aria-labelledby="h1">
        <div class="rmss-pane-h"><h1 id="h1" class="rmss-h1 rmss-h1-sm" tabindex="-1">Gestion › Équipe et postes</h1>
          <span class="rmemp-chip c">${ic('shield-check')}Accès protégé</span></div>
        <div class="rmss-scroll" role="region" aria-labelledby="capProfiles" tabindex="0">
        <table class="rmss-grid"><caption id="capProfiles">Profils configurés · ${esc(e.name)} (fictifs)</caption>
          <thead><tr><th scope="col">Profil</th><th scope="col">Espace</th><th scope="col">Rôle</th><th scope="col">Périmètre</th><th scope="col">PIN</th></tr></thead>
          <tbody>${e.profiles.map((p) => `<tr><th scope="row">${esc(p.name)}</th><td>${p.space === 'restaurant' ? 'Restaurant' : 'Réception'}</td><td>${esc(p.roleLabel)}</td>
            <td>${p.rank ? esc(RANKS[p.rank].name) : (p.role === 'host' ? 'Tout l’établissement' : 'Réception')}</td><td>${lockLeft(p.id) ? '<span class="rmemp-chip al">Verrouillé</span>' : '<span class="rmemp-chip a">Défini</span>'}</td></tr>`).join('')}</tbody>
        </table></div>
        <h2 class="rmemp-h3 rmss-mt">Postes associés</h2>
        <ul class="rmss-arr"><li><span class="rmss-arr-t">${ic('monitor')}</span><span class="rmss-arr-n"><b>Tablette salle · Comptoir</b><small>Restaurant · Réception · Administration protégée</small></span><button type="button" class="rmemp-btn" data-act="table" data-do="Révoquer (fictif)" data-t="le poste">Révoquer</button></li>
          <li><span class="rmss-arr-t">${ic('monitor')}</span><span class="rmss-arr-n"><b>PC Réception</b><small>Réception · Administration protégée</small></span><button type="button" class="rmemp-btn" data-act="table" data-do="Révoquer (fictif)" data-t="le poste">Révoquer</button></li></ul>
        <p class="rmss-foot">${ic('info')}<span>Démonstration non fonctionnelle. Le verrouillage ou la fermeture de cette session renvoie au choix initial : l’administration se rouvre toujours par l’accès protégé, jamais par PIN.</span></p>
      </section>
    </div>`;
  }
  function viewSession() {
    if (S.session.admin) return viewAdmin();
    const p = profile(S.session.id);
    if (p.role === 'server') return viewServer(p);
    if (p.role === 'host') return viewHost();
    return viewReception();
  }

  /* ——— Rendu ——— */
  function render(moveFocus) {
    const root = app();
    const unpaired = S.station === 'unpaired' || S.station === 'revoked';
    if (unpaired && !['admin-login', 'pair-config'].includes(S.screen)) S.screen = 'unpaired';
    let body;
    switch (S.screen) {
      case 'unpaired': body = viewUnpaired(); break;
      case 'pin': body = viewPin(); break;
      case 'locked': body = viewLocked(); break;
      case 'admin-login': body = viewAdminLogin(); break;
      case 'pair-config': body = viewPairConfig(); break;
      case 'session': body = viewSession(); break;
      default: body = viewHome();
    }
    root.dataset.screen = S.screen;
    root.innerHTML = topbar() + `<div class="rmss-body-in">${body}</div>`;
    if (moveFocus) {
      const target = S.screen === 'pin' || S.screen === 'locked'
        ? root.querySelector('.rmemp-key:not([disabled])') || root.querySelector('#h1')
        : (S.screen === 'admin-login' ? root.querySelector('input[name="id"]') : root.querySelector('#h1'));
      if (target) target.focus({ preventScroll: false });
    } else if (lastFocus) {
      const again = lastFocus.id ? root.querySelector('#' + lastFocus.id) : (lastFocus.sel ? root.querySelector(lastFocus.sel) : null);
      if (again) again.focus();
    }
    lastFocus = null;
  }
  function keepFocus(el) {
    if (!el) return;
    if (el.id) lastFocus = { id: el.id };
    else if (el.dataset && el.dataset.act) {
      const extra = el.dataset.d ? `[data-d="${el.dataset.d}"]` : (el.dataset.id ? `[data-id="${el.dataset.id}"]` : '');
      lastFocus = { sel: `[data-act="${el.dataset.act}"]${extra}` };
    }
  }

  /* ——— PIN : vérification SIMULÉE (le produit interroge le serveur) ——— */
  function pushDigit(d) {
    const p = profile(S.profileId);
    if (!p || !S.online || lockLeft(p.id) || pinBuffer.length >= 4) return;
    pinBuffer += d; pinError = '';
    if (pinBuffer.length < 4) { render(false); return; }
    const ok = pinBuffer === DEMO_PIN; clearPin();
    if (ok) {
      S.tries[p.id] = 0;
      const resumed = S.screen === 'locked';
      S.session = { id: p.id, admin: false };
      go('session');
      toast(resumed ? `Session de ${p.name} reprise.` : `Session ouverte pour ${p.name}.`);
      return;
    }
    S.tries[p.id] = (S.tries[p.id] || 0) + 1;
    const remaining = MAX_TRIES - S.tries[p.id];
    if (remaining <= 0) {
      S.lockedUntil[p.id] = now() + LOCK_SECONDS * 1000; S.tries[p.id] = 0;
      pinError = '';
    } else {
      pinError = `Code incorrect. Encore ${remaining} essai${remaining > 1 ? 's' : ''} avant verrouillage.`;
    }
    render(false);
    const k = app().querySelector('.rmemp-key:not([disabled])') || app().querySelector('[data-act="back"],[data-act="switch"]');
    if (k) k.focus();
  }

  function lockSession(reason) {
    if (!S.session || S.screen !== 'session') return;
    if (S.session.admin) { S.session = null; go('home'); toast('Session administrateur fermée. Réouverture par l’accès protégé uniquement.'); return; }
    S.profileId = S.session.id; go('locked');
    toast(reason === 'idle' ? 'Verrouillage automatique après inactivité.' : 'Session verrouillée.');
  }

  /* ——— Événements ——— */
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || !app().contains(b) || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'space') { S.space = b.dataset.space; keepFocus(b); render(false); return; }
    if (act === 'pick') {
      if (b.getAttribute('aria-disabled') === 'true') { toast('Profil verrouillé temporairement après trop d’essais.'); return; }
      S.profileId = b.dataset.id; go('pin'); return;
    }
    if (act === 'digit') { keepFocus(b); pushDigit(b.dataset.d); return; }
    if (act === 'erase') { pinBuffer = pinBuffer.slice(0, -1); keepFocus(b); render(false); return; }
    if (act === 'back' || act === 'home') { S.profileId = null; S.adminPurpose = null; go(S.station === 'unpaired' || S.station === 'revoked' ? 'unpaired' : 'home'); return; }
    if (act === 'lock') { lockSession('manual'); return; }
    if (act === 'switch') { const n = S.session && profile(S.session.id); S.session = null; S.profileId = null; go('home'); if (n) toast(`Session de ${n.name} fermée.`); return; }
    if (act === 'admin') { S.adminPurpose = b.dataset.purpose; go('admin-login'); return; }
    if (act === 'admin-exit') { S.session = null; go('home'); toast('Administration fermée.'); return; }
    if (act === 'table') { toast(`${b.dataset.do} ${b.dataset.t} · action fictive, rien n’est enregistré.`); return; }
  });

  document.addEventListener('submit', (ev) => {
    const f = ev.target.closest('form[data-form]'); if (!f) return;
    ev.preventDefault();
    if (f.dataset.form === 'admin') {
      const err = $('#adminErr');
      if (!S.online) return;
      if (!f.id.value.trim() || !f.pw.value) { err.hidden = false; err.textContent = 'Renseignez l’identifiant et le mot de passe.'; (f.id.value.trim() ? f.pw : f.id).focus(); return; }
      if (/^\d{4}$/.test(f.pw.value)) { err.hidden = false; err.textContent = 'Un code PIN ne donne pas accès à l’administration. Utilisez le mot de passe du compte responsable.'; f.pw.value = ''; f.pw.focus(); return; }
      f.pw.value = '';
      if (S.adminPurpose === 'pair') { go('pair-config'); return; }
      S.session = { admin: true }; go('session'); toast('Accès administrateur ouvert (simulation).');
      return;
    }
    if (f.dataset.form === 'pair') {
      S.station = f.est.value; S.adminPurpose = null; S.space = 'restaurant'; $('#labStation').value = S.station;
      go('home'); toast(`Poste associé à ${ESTABLISHMENTS[S.station].name}. Profils affichés.`);
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (!app().contains(document.activeElement) && document.activeElement !== document.body) return;
    const pinScreen = S.screen === 'pin' || S.screen === 'locked';
    if (pinScreen && /^[0-9]$/.test(ev.key)) { ev.preventDefault(); pushDigit(ev.key); return; }
    if (pinScreen && ev.key === 'Backspace') { ev.preventDefault(); pinBuffer = pinBuffer.slice(0, -1); render(false); const k = app().querySelector('.rmemp-key:not([disabled])'); if (k) k.focus(); return; }
    if (ev.key === 'Escape') {
      if (S.screen === 'pin' || S.screen === 'admin-login' || S.screen === 'pair-config') { ev.preventDefault(); S.profileId = null; go(S.station === 'unpaired' || S.station === 'revoked' ? 'unpaired' : 'home'); }
      return;
    }
    if (S.screen === 'session' && ev.altKey && (ev.key === 'v' || ev.key === 'V')) { ev.preventDefault(); lockSession('manual'); return; }
    const tab = ev.target.closest && ev.target.closest('[role="tab"]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
      ev.preventDefault();
      const ids = SPACES.map((s) => s.id); let i = ids.indexOf(S.space);
      i = ev.key === 'Home' ? 0 : ev.key === 'End' ? ids.length - 1 : (i + (ev.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
      S.space = ids[i]; lastFocus = { id: 'tab-' + ids[i] }; render(false);
    }
  });

  // Effacement du PIN quand la page est masquée (même règle que #350).
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearPin(); } });
  window.addEventListener('pagehide', clearPin);

  // Décompte des profils verrouillés (rafraîchit seulement l'écran concerné).
  setInterval(() => {
    const anyLocked = Object.keys(S.lockedUntil).some((id) => S.lockedUntil[id] > now() - 1500);
    if (!anyLocked) return;
    if (['home', 'pin', 'locked'].includes(S.screen)) { keepFocus(document.activeElement); render(false); }
    Object.keys(S.lockedUntil).forEach((id) => { if (S.lockedUntil[id] <= now() - 1500) delete S.lockedUntil[id]; });
  }, 1000);

  /* ——— Commandes de la maquette ——— */
  function wireLab() {
    $('#labFrame').addEventListener('change', (e) => { $('#stage').dataset.frame = e.target.value; });
    $('#labTheme').addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === 'auto') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', v);
    });
    $('#labStation').addEventListener('change', (e) => {
      S.station = e.target.value; S.session = null; S.profileId = null; S.space = 'restaurant';
      go(S.station === 'unpaired' || S.station === 'revoked' ? 'unpaired' : 'home');
    });
    $('#labNet').addEventListener('click', (e) => {
      S.online = !S.online; e.currentTarget.setAttribute('aria-pressed', String(!S.online));
      e.currentTarget.textContent = S.online ? 'Couper la connexion' : 'Rétablir la connexion';
      if (S.online) { S.lastSync = '12:' + String(42 + Math.floor(Math.random() * 10)); toast('Connexion rétablie. Données resynchronisées.'); }
      clearPin(); render(false);
    });
    $('#labIdle').addEventListener('click', () => {
      if (S.screen === 'session') lockSession('idle');
      else toast('Ouvrez d’abord une session pour simuler l’inactivité.');
    });
    $('#labReset').addEventListener('click', () => {
      S = initial(); clearPin(); pinError = '';
      ['labFrame', 'labTheme'].forEach((id) => { $('#' + id).value = 'auto'; });
      $('#labStation').value = 'A'; $('#stage').dataset.frame = 'auto';
      document.documentElement.removeAttribute('data-theme');
      const n = $('#labNet'); n.setAttribute('aria-pressed', 'false'); n.textContent = 'Couper la connexion';
      go('home');
    });
  }

  function start() { wireLab(); render(false); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  // Exposé uniquement pour les preuves automatisées de la maquette.
  window.__rmssDemo = { state: () => ({ screen: S.screen, station: S.station, online: S.online, session: S.session && { ...S.session } }) };
})();
