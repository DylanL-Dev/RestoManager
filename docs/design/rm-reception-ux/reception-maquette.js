'use strict';
/* RM-RECEPTION-UX — maquette interactive de l'espace Réception hôtel.
 *
 * Maquette uniquement : aucune authentification, aucun SQL, aucun appel réseau, aucun stockage.
 * Toutes les données sont fictives et vivent en mémoire. Les contrôles « serveur » (PIN,
 * disponibilité au moment de confirmer, conflit de chambre, droits Réception, établissement)
 * sont SIMULÉS ici ; dans le produit ils sont décidés par le moteur et le socle de sessions (#355).
 *
 * Ouverture du poste : reprise telle quelle du parcours Réception de #359 (écran « Qui prend le
 * service ? », onglet Réception, PIN à 4 chiffres, Verrouiller Alt+V, Changer d'utilisateur).
 * Aucune table, aucun rang, aucune fusion, aucun Live Floor ni Coup de feu dans cet espace. */
(function () {
  const DEMO_PIN = '2580';
  const MAX_TRIES = 3;
  const LOCK_SECONDS = 30;
  const NOW = '12:20';                 // heure fictive du poste
  const CAPACITY = 16;                 // couverts par créneau de 15 min (fictif)

  /* ——— Données fictives ——— */
  const EST = { name: 'Hôtel Les Tilleuls', station: 'Poste Réception · Hall' };
  const PROFILES = [
    { id: 'sarah', name: 'Sarah Lemoine', roleLabel: 'Réceptionniste', space: 'reception' },
    { id: 'malik', name: 'Malik Benali', roleLabel: 'Réception de nuit', space: 'reception' },
    { id: 'lea', name: 'Léa Marchand', roleLabel: 'Serveuse · Rang 1', space: 'restaurant' },
    { id: 'ines', name: 'Inès Carpentier', roleLabel: 'Accueil Restaurant', space: 'restaurant' }
  ];
  const DAYS = [
    { id: 0, short: 'Aujourd’hui', long: 'vendredi 18 décembre', rel: 'aujourd’hui' },
    { id: 1, short: 'Demain', long: 'samedi 19 décembre', rel: 'demain' },
    { id: 2, short: 'Dim. 20', long: 'dimanche 20 décembre', rel: 'dimanche' }
  ];
  const SERVICES = {
    dej: { label: 'Déjeuner', icon: 'sun', slots: ['12:00', '12:15', '12:30', '12:45', '13:00', '13:15', '13:30'] },
    din: { label: 'Dîner', icon: 'moon', slots: ['19:00', '19:15', '19:30', '19:45', '20:00', '20:15', '20:30', '20:45', '21:00', '21:15'] }
  };
  const REMAIN0 = {
    0: { dej: [6, 4, 0, 2, 0, 6, 10], din: [12, 8, 4, 6, 3, 0, 0, 5, 9, 14] },
    1: { dej: [10, 8, 6, 6, 8, 12, 16], din: [6, 4, 0, 0, 0, 2, 4, 8, 12, 16] },
    2: { dej: [16, 16, 14, 12, 12, 16, 16], din: [14, 12, 10, 10, 8, 10, 12, 14, 16, 16] }
  };
  const HOLD = '0|din|19:45';          // maintenu par une autre prise de réservation en cours
  const RACE = '0|din|20:00';          // affiché disponible, complété par un autre poste avant confirmation
  const STATUS = {
    confirmed: { label: 'Confirmée', chip: 'a', icon: 'circle-check' },
    arrived: { label: 'Arrivée au restaurant', chip: 'h', icon: 'utensils' },
    moved: { label: 'Heure modifiée par le restaurant', chip: 'c', icon: 'clock-3' },
    cancelled: { label: 'Annulée', chip: 'w', icon: 'x' }
  };
  const RES0 = [
    { id: 'r5', day: 0, svc: 'dej', time: '12:00', name: 'M. Lindqvist', room: '102', pax: 2, status: 'arrived', note: '' },
    { id: 'r1', day: 0, svc: 'dej', time: '12:45', name: 'M. et Mme Petit', room: '118', pax: 2, status: 'confirmed', note: '' },
    { id: 'r2', day: 0, svc: 'din', time: '19:30', name: 'Famille Roussel', room: '305', pax: 4, status: 'confirmed', note: 'Chaise haute' },
    { id: 'r3', day: 0, svc: 'din', time: '20:00', name: 'M. Haddad', room: '214', pax: 2, status: 'confirmed', note: '' },
    { id: 'r4', day: 0, svc: 'din', time: '20:30', name: 'Mme Okafor', room: '207', pax: 1, status: 'confirmed', note: 'Arrivée tardive possible' },
    { id: 'r6', day: 1, svc: 'din', time: '19:00', name: 'Groupe Atelier', room: '310', pax: 6, status: 'confirmed', note: 'Séminaire' },
    { id: 'r7', day: 1, svc: 'dej', time: '12:30', name: 'Mme Bernard', room: '121', pax: 2, status: 'cancelled', note: '' }
  ];
  const NOTIF0 = [
    { id: 'n2', at: '12:06', kind: 'arrived', unread: true, text: 'Le restaurant a accueilli M. Lindqvist (ch. 102), 2 couverts.' },
    { id: 'n1', at: '11:52', kind: 'busy', unread: true, text: 'Dîner de ce soir presque complet : plus de place à 20:15 et 20:30.' },
    { id: 'n3', at: '09:12', kind: 'confirmed', unread: false, text: 'Réservation confirmée : Famille Roussel (ch. 305), 4 couverts, ce soir 19:30.' },
    { id: 'n4', at: '08:40', kind: 'cancelled', unread: false, text: 'Annulation enregistrée : Mme Bernard (ch. 121), demain 12:30.' }
  ];
  const NOTIF_ICON = { arrived: 'utensils', busy: 'triangle-alert', confirmed: 'circle-check', cancelled: 'calendar-x', moved: 'clock-3' };
  const DENY = {
    role: { code: 'REFUS-ROLE', title: 'Espace Réception non autorisé', closes: true,
      text: 'Le profil Léa Marchand (Serveuse · Rang 1) a ouvert un lien direct vers la Réception. Le serveur vérifie le rôle à chaque appel : ce profil n’a pas les droits Réception.' },
    est: { code: 'REFUS-ETABLISSEMENT', title: 'Réservation hors de votre établissement', closes: false,
      text: 'Le lien ouvert concerne une réservation d’un autre établissement. Ce poste est associé à Hôtel Les Tilleuls : rien de cette réservation n’est affiché.' },
    tables: { code: 'REFUS-TABLES', title: 'Action de service non disponible en Réception', closes: false,
      text: 'Installer, libérer, déplacer ou regrouper des tables relève du Restaurant. Utilisez « Prévenir le restaurant » pour transmettre une demande.' },
    revoked: { code: 'REFUS-DROITS-RETIRES', title: 'Vos droits Réception ont été retirés', closes: true,
      text: 'Un responsable a modifié votre profil dans Gestion › Équipe. Votre dernière action n’a pas été enregistrée et la session est fermée.' }
  };

  /* ——— État (mémoire seulement) ——— */
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const blankDraft = () => ({ editId: null, name: '', room: '', pax: 2, day: 0, svc: 'din', time: null, note: '' });
  const initial = () => ({
    online: true, screen: 'home', space: 'reception', profileId: null, session: null,
    tries: {}, lockedUntil: {}, view: 'suivi', filter: 'today', q: '', availDay: 0, availPax: 2,
    draft: blankDraft(), result: null, checking: false, formErr: null,
    reservations: clone(RES0), notifs: clone(NOTIF0), remain: clone(REMAIN0), raced: false,
    revoked: false, deny: null, highlight: null, lastSync: '12:20', seq: 10
  });
  let S = initial();
  let pinBuffer = '';
  let pinError = '';

  const $ = (sel, root = document) => root.querySelector(sel);
  const app = () => $('#app');
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ic(name, cls) {
    const L = window.lucide;
    const svg = L && L.createIcon ? L.createIcon(name, { className: 'rmemp-i' + (cls ? ' ' + cls : '') }) : null;
    return svg ? svg.outerHTML : '<span class="rmemp-i" aria-hidden="true"></span>';
  }
  const profile = (id) => PROFILES.find((p) => p.id === id) || null;
  const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const lockLeft = (id) => Math.max(0, Math.ceil(((S.lockedUntil[id] || 0) - Date.now()) / 1000));
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  const unread = () => S.notifs.filter((n) => n.unread).length;
  const canWrite = () => S.online;
  const slotKey = (day, svc, time) => `${day}|${svc}|${time}`;

  /* ——— Disponibilités : même vocabulaire d'états que booking-availability.js, sans tables ——— */
  function remaining(day, svc, time) { return S.remain[day][svc][SERVICES[svc].slots.indexOf(time)]; }
  function slotState(day, svc, time, pax, ignoreId) {
    if (day === 0 && time <= NOW) return 'past';
    if (slotKey(day, svc, time) === HOLD) return 'hold';
    let left = remaining(day, svc, time);
    if (ignoreId) { const r = S.reservations.find((x) => x.id === ignoreId); if (r && r.day === day && r.svc === svc && r.time === time && r.status !== 'cancelled') left += r.pax; }
    if (left <= 0) return 'full';
    if (left < pax) return 'short';
    return left - pax < 4 ? 'few' : 'ok';
  }
  const SLOT_LABEL = { ok: 'Disponible', few: 'Dernières places', short: 'Trop peu de places', full: 'Complet', hold: 'Momentanément bloqué', past: 'Passé' };
  const bookable = (st) => st === 'ok' || st === 'few';
  function alternatives(d) {
    const out = [];
    const minutes = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    const same = SERVICES[d.svc].slots
      .filter((t) => t !== d.time && bookable(slotState(d.day, d.svc, t, d.pax, d.editId)))
      .sort((a, b) => Math.abs(minutes(a) - minutes(d.time)) - Math.abs(minutes(b) - minutes(d.time)))
      .slice(0, 3).sort();
    same.forEach((t) => out.push({ day: d.day, svc: d.svc, time: t }));
    for (let k = d.day + 1; k < DAYS.length && out.length < 4; k += 1) {
      if (bookable(slotState(k, d.svc, d.time, d.pax, d.editId))) { out.push({ day: k, svc: d.svc, time: d.time }); break; }
    }
    return out;
  }
  function roomConflict(d) {
    return S.reservations.find((r) => r.id !== d.editId && r.status !== 'cancelled' && r.room === d.room && r.day === d.day && r.svc === d.svc) || null;
  }

  /* ——— Messages éphémères et focus ——— */
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.dataset.on = 'true';
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.dataset.on = 'false'; t.textContent = ''; }, 3600);
  }
  function focusKey(el) {
    if (!el || !app().contains(el)) return null;
    if (el.id) return '#' + el.id;
    if (el.name && el.type === 'radio') return `[name="${el.name}"][value="${el.value}"]`;
    if (el.name) return `[name="${el.name}"]`;
    if (el.dataset && el.dataset.act) {
      let s = `[data-act="${el.dataset.act}"]`;
      ['id', 'd', 'v', 'k'].forEach((k) => { if (el.dataset[k] !== undefined) s += `[data-${k}="${el.dataset[k]}"]`; });
      return s;
    }
    return null;
  }
  /* Remplissage animé des jauges : à l'arrivée dans Disponibilités et à chaque changement de jour. */
  let fillKey = null;
  function render(focus) {
    if (!(S.screen === 'app' && S.view === 'dispo')) fillKey = null;
    const root = app();
    const keep = focus === undefined ? focusKey(document.activeElement) : null;
    let body;
    switch (S.screen) {
      case 'pin': body = viewPin(); break;
      case 'locked': body = viewLocked(); break;
      case 'denied': body = viewDenied(); break;
      case 'app': body = viewApp(); break;
      default: body = viewHome();
    }
    root.dataset.screen = S.screen;
    root.innerHTML = topbar() + `<div class="rmrx-body-in">${body}</div>`;
    let target = null;
    if (typeof focus === 'string') target = root.querySelector(focus);
    else if (focus === true) target = (S.screen === 'pin' || S.screen === 'locked') ? root.querySelector('.rmemp-key:not([disabled])') : root.querySelector('#h1');
    else if (keep) target = root.querySelector(keep);
    if (target) {
      target.focus({ preventScroll: focus !== true });
      if (target.type === 'search' || target.type === 'text') { const n = target.value.length; target.setSelectionRange(n, n); }
    }
  }
  function go(screen, focus = true) {
    if (screen !== 'pin' && screen !== 'locked') pinBuffer = '';
    pinError = '';
    S.screen = screen; render(focus);
  }
  function setView(view, focus = true) {
    S.view = view; S.result = null; S.formErr = null;
    // Ouvrir la liste marque les notifications comme lues ; « nouvelle » reste affiché le temps de la consultation.
    S.notifs.forEach((n) => { n.fresh = view === 'notifs' && n.unread; if (view === 'notifs') n.unread = false; });
    render(focus);
  }

  /* ——— Barre supérieure (identique au parcours #359) ——— */
  function topbar() {
    const net = S.online
      ? `<span class="rmrx-net ok">${ic('wifi')}<span>En ligne</span></span>`
      : `<span class="rmrx-net off">${ic('wifi-off')}<span>Hors ligne</span></span>`;
    let who = '';
    if (S.session && (S.screen === 'app' || S.screen === 'denied')) {
      const p = profile(S.session.id);
      who = `<div class="rmrx-sessbar" role="group" aria-label="Session en cours">
        <span class="rmrx-who"><span class="rmemp-avatar rmrx-av" aria-hidden="true">${esc(initials(p.name))}</span><span><b>${esc(p.name)}</b><small>${esc(p.roleLabel)}</small></span></span>
        <button type="button" class="rmemp-btn" data-act="lock" aria-keyshortcuts="Alt+V">${ic('lock-keyhole')}<span>Verrouiller</span></button>
        <button type="button" class="rmemp-btn" data-act="switch">${ic('users')}<span>Changer d’utilisateur</span></button>
      </div>`;
    }
    return `<header class="rmrx-top">
      <span class="rmrx-brand">${ic('hotel')}<span>RestoManager</span></span>
      <span class="rmrx-where"><b>${esc(EST.name)}</b><small>${ic('monitor')}${esc(EST.station)} · ven. 18 déc. ${NOW}</small></span>
      ${net}${who}
    </header>
    ${S.online ? '' : `<p class="rmemp-alert w rmrx-offline" role="status">${ic('wifi-off')}<span><b>Connexion perdue · dernière synchronisation ${esc(S.lastSync)}</b>Consultation seulement : aucune réservation n’est créée, modifiée ni annulée, les disponibilités sont à revérifier. Le poste reprend seul au retour du réseau.</span></p>`}`;
  }

  /* ——— Ouverture du poste (#359, onglet Réception) ——— */
  const SPACES = [
    { id: 'restaurant', label: 'Restaurant', icon: 'utensils' },
    { id: 'reception', label: 'Réception', icon: 'hotel' },
    { id: 'admin', label: 'Administration', icon: 'shield-check' }
  ];
  function viewHome() {
    const tabs = SPACES.map((sp) => `<button type="button" role="tab" id="tab-${sp.id}" aria-controls="panel" aria-selected="${S.space === sp.id}" tabindex="${S.space === sp.id ? 0 : -1}" data-act="space" data-v="${sp.id}">${ic(sp.icon)}<span>${sp.label}</span></button>`).join('');
    let panel;
    if (S.space === 'reception') {
      panel = `<ul class="rmemp-profiles rmrx-profiles" aria-label="Profils Réception">${PROFILES.filter((p) => p.space === 'reception').map((p) => {
        const left = lockLeft(p.id);
        return `<li><button type="button" class="rmemp-profile rmrx-profile" data-act="pick" data-id="${p.id}" ${left ? 'aria-disabled="true"' : ''}>
          <span class="rmemp-avatar rmrx-av" aria-hidden="true">${esc(initials(p.name))}</span>
          <span class="rmemp-profile-text"><b>${esc(p.name)}</b><small>${esc(p.roleLabel)}</small>
          ${left ? `<span class="rmemp-chip al">${ic('lock-keyhole')}Verrouillé · ${fmt(left)}</span>` : ''}</span>${ic('chevron-right')}
        </button></li>`;
      }).join('')}</ul>
      <p class="rmrx-foot">${ic('info')}<span>Profils configurés dans <b>Gestion › Équipe</b> pour <b>${esc(EST.name)}</b>, visibles uniquement sur les postes associés à cet établissement.</span></p>`;
    } else {
      panel = `<p class="rmemp-alert i">${ic('info')}<span><b>Parcours présenté dans la maquette des sessions personnelles (#359)</b>Cette maquette détaille uniquement l’espace Réception. Les espaces ${S.space === 'admin' ? 'Administration (accès protégé, jamais par PIN)' : 'Restaurant'} ne sont pas reproduits ici.</span></p>`;
    }
    return `<section class="rmrx-home" aria-labelledby="h1">
      <div><h1 id="h1" class="rmrx-h1" tabindex="-1">Qui prend le service ?</h1>
      <p class="rmrx-lead">Choisissez votre espace puis votre profil.</p></div>
      <div class="rmrx-tabs" role="tablist" aria-label="Espace">${tabs}</div>
      <div id="panel" role="tabpanel" aria-labelledby="tab-${S.space}" class="rmrx-panel">${panel}</div>
    </section>`;
  }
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
    return `<section class="rmemp-pin rmrx-pin" aria-labelledby="h1">
      <div class="rmemp-pin-who"><span class="rmemp-avatar rmrx-av" aria-hidden="true">${esc(initials(p.name))}</span><span><b>${esc(p.name)}</b><small>${esc(p.roleLabel)}</small></span></div>
      <h1 id="h1" class="rmrx-h1 rmrx-h1-sm" tabindex="-1">${esc(title)}</h1>
      <p class="rmrx-hint">${esc(intro)}</p>
      <div class="rmemp-dots" role="img" aria-label="${pinBuffer.length} chiffres saisis sur 4">${dots}</div>
      ${msg}
      <div class="rmemp-keys" role="group" aria-label="Clavier du code PIN" aria-describedby="pinMsg">${keys}
        <button type="button" class="rmemp-key rmemp-key-alt" data-act="${cancelAct}">${esc(cancelLabel)}</button>
        <button type="button" class="rmemp-key" data-act="digit" data-d="0" ${disabled ? 'disabled' : ''}>0</button>
        <button type="button" class="rmemp-key rmemp-key-alt" data-act="erase" aria-label="Effacer le dernier chiffre" ${disabled || !pinBuffer ? 'disabled' : ''}>${ic('arrow-left')}</button>
      </div>
      <p class="rmrx-kbd">Clavier : chiffres · Retour arrière · Échap</p>
    </section>`;
  }
  const viewPin = () => `<div class="rmrx-center">${pinPad({ title: 'Code PIN', intro: 'Code personnel à 4 chiffres, valable sur ce poste associé.', cancelLabel: 'Retour', cancelAct: 'home' })}</div>`;
  function viewLocked() {
    const p = profile(S.session.id);
    return `<div class="rmrx-center rmrx-locked">
      <p class="rmrx-badge warn">${ic('lock-keyhole')}Session verrouillée · Réception en pause pour ${esc(p.name.split(' ')[0])}</p>
      ${pinPad({ title: 'Déverrouiller', intro: 'Saisissez votre PIN pour reprendre où vous en étiez.', cancelLabel: 'Changer', cancelAct: 'switch' })}
    </div>`;
  }
  function pushDigit(d) {
    const p = profile(S.profileId);
    if (!p || !S.online || lockLeft(p.id) || pinBuffer.length >= 4) return;
    pinBuffer += d; pinError = '';
    if (pinBuffer.length < 4) { render(); return; }
    const ok = pinBuffer === DEMO_PIN; pinBuffer = '';
    if (ok) {
      S.tries[p.id] = 0;
      const resumed = S.screen === 'locked';
      S.session = { id: p.id };
      go('app');
      toast(resumed ? `Session de ${p.name} reprise.` : `Session Réception ouverte pour ${p.name}.`);
      return;
    }
    S.tries[p.id] = (S.tries[p.id] || 0) + 1;
    const rest = MAX_TRIES - S.tries[p.id];
    if (rest <= 0) { S.lockedUntil[p.id] = Date.now() + LOCK_SECONDS * 1000; S.tries[p.id] = 0; }
    else pinError = `Code incorrect. Encore ${rest} essai${rest > 1 ? 's' : ''} avant verrouillage.`;
    render('.rmemp-key:not([disabled]), [data-act="home"], [data-act="switch"]');
  }

  /* ——— Espace Réception ——— */
  const NAV = [
    { id: 'suivi', label: 'Suivi', long: 'Réservations', icon: 'clipboard-list' },
    { id: 'new', label: 'Nouvelle', long: 'Nouvelle réservation', icon: 'calendar-plus', keys: 'Alt+N' },
    { id: 'dispo', label: 'Places', long: 'Disponibilités', icon: 'calendar-days' },
    { id: 'notifs', label: 'Alertes', long: 'Notifications', icon: 'bell' }
  ];
  function viewApp() {
    const n = unread();
    const nav = NAV.map((it) => `<li><button type="button" class="rmrx-nav-b" data-act="view" data-v="${it.id}" ${S.view === it.id ? 'aria-current="page"' : ''} ${it.keys ? `aria-keyshortcuts="${it.keys}"` : ''}>
      <span class="rmrx-nav-ic">${ic(it.icon)}${it.id === 'notifs' && n ? `<span class="rmrx-count" aria-hidden="true">${n}</span>` : ''}</span>
      <span class="rmrx-nav-l">${esc(it.long)}</span><span class="rmrx-nav-s" aria-hidden="true">${esc(it.label)}</span>${it.id === 'notifs' && n ? `<span class="rmrx-sr">, ${plural(n, 'non lue')}</span>` : ''}
    </button></li>`).join('');
    const views = { suivi: viewSuivi, new: viewNew, dispo: viewDispo, notifs: viewNotifs };
    return `<div class="rmrx-shell">
      <nav class="rmrx-nav" aria-label="Réception"><ul>${nav}</ul></nav>
      <div class="rmrx-main">${views[S.view]()}</div>
    </div>`;
  }
  function head(title, extra = '') {
    return `<div class="rmrx-pane-h"><h1 id="h1" class="rmrx-h1 rmrx-h1-sm" tabindex="-1">${esc(title)}</h1>${extra}</div>`;
  }
  const roomTag = (r) => `<span class="rmrx-room">${ic('bed-double')}Ch. ${esc(r.room)}</span>`;

  /* Suivi */
  function viewSuivi() {
    const filters = [['today', 'Aujourd’hui'], ['tomorrow', 'Demain'], ['all', 'À venir']];
    const q = S.q.trim().toLowerCase();
    const list = S.reservations
      .filter((r) => (S.filter === 'today' ? r.day === 0 : S.filter === 'tomorrow' ? r.day === 1 : true))
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.room.includes(q))
      .sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
    const active = list.filter((r) => r.status !== 'cancelled');
    const pax = active.reduce((s, r) => s + r.pax, 0);
    const groups = [];
    list.forEach((r) => {
      const g = `${r.day}|${r.svc}`;
      let grp = groups.find((x) => x.k === g);
      if (!grp) { grp = { k: g, day: r.day, svc: r.svc, items: [] }; groups.push(grp); }
      grp.items.push(r);
    });
    const card = (r) => {
      const st = STATUS[r.status];
      const done = r.status === 'cancelled' || r.status === 'arrived';
      return `<li class="rmrx-res ${S.highlight === r.id ? 'is-new' : ''}" data-status="${r.status}" id="res-${r.id}">
        <span class="rmrx-res-t">${esc(r.time)}</span>
        <span class="rmrx-res-n"><b>${esc(r.name)}</b>
          <small>${roomTag(r)}<span>${ic('users')}${plural(r.pax, 'couvert')}</span>${r.note ? `<span>${ic('notebook-pen')}${esc(r.note)}</span>` : ''}</small></span>
        <span class="rmemp-chip ${st.chip}">${ic(st.icon)}${st.label}</span>
        ${done ? '' : `<span class="rmrx-res-a">
          <button type="button" class="rmemp-btn" data-act="edit" data-id="${r.id}" ${canWrite() ? '' : 'disabled'}>${ic('pencil')}<span>Modifier</span><span class="rmrx-sr"> la réservation de ${esc(r.name)}</span></button>
          <button type="button" class="rmemp-btn" data-act="notify" data-id="${r.id}" ${canWrite() ? '' : 'disabled'}>${ic('send')}<span>Prévenir le restaurant</span><span class="rmrx-sr"> pour ${esc(r.name)}</span></button>
          <button type="button" class="rmemp-btn rmrx-danger" data-act="cancel" data-id="${r.id}" ${canWrite() ? '' : 'disabled'}>${ic('calendar-x')}<span>Annuler</span><span class="rmrx-sr"> la réservation de ${esc(r.name)}</span></button>
        </span>`}
      </li>`;
    };
    return `<section class="rmrx-pane" aria-labelledby="h1">
      ${head('Réservations restaurant des clients', `<button type="button" class="rmemp-btn p" data-act="view" data-v="new" ${canWrite() ? '' : 'disabled'}>${ic('calendar-plus')}<span>Nouvelle réservation</span></button>`)}
      <div class="rmrx-tools">
        <div class="rmrx-seg" role="group" aria-label="Période">${filters.map(([k, l]) => `<button type="button" data-act="filter" data-v="${k}" aria-pressed="${S.filter === k}">${l}</button>`).join('')}</div>
        <label class="rmrx-search">${ic('search')}<span class="rmrx-sr">Rechercher un client ou une chambre</span><input id="q" name="q" type="search" autocomplete="off" placeholder="Client ou chambre" value="${esc(S.q)}"></label>
      </div>
      <p class="rmrx-sum" aria-live="polite">${plural(active.length, 'réservation')} active${active.length > 1 ? 's' : ''} · ${plural(pax, 'couvert')}</p>
      ${groups.length ? groups.map((g) => `<div class="rmrx-group"><h2 class="rmemp-h3">${ic(SERVICES[g.svc].icon)}${esc(SERVICES[g.svc].label)} · ${esc(DAYS[g.day].long)}</h2>
        <ul class="rmrx-list">${g.items.map(card).join('')}</ul></div>`).join('')
        : `<p class="rmemp-empty">${ic('inbox')}<b>Aucune réservation</b>Rien ne correspond à cette période ou à cette recherche.</p>`}
    </section>`;
  }

  /* Création / modification */
  function viewNew() {
    const d = S.draft;
    const editing = !!d.editId;
    const days = DAYS.map((x) => `<label class="rmrx-pill"><input type="radio" name="day" value="${x.id}" ${d.day === x.id ? 'checked' : ''}><span>${esc(x.short)}</span></label>`).join('');
    const svcs = Object.keys(SERVICES).map((k) => `<label class="rmrx-pill"><input type="radio" name="svc" value="${k}" ${d.svc === k ? 'checked' : ''}><span>${ic(SERVICES[k].icon)}${SERVICES[k].label}</span></label>`).join('');
    const slots = SERVICES[d.svc].slots.map((t) => {
      const st = S.online ? slotState(d.day, d.svc, t, d.pax, d.editId) : 'stale';
      if (st === 'past') return '';
      const left = remaining(d.day, d.svc, t);
      const sub = st === 'stale' ? 'À revérifier' : st === 'hold' ? 'Bloqué un instant' : (st === 'full' ? 'Complet' : st === 'short' ? `${left} place${left > 1 ? 's' : ''}` : `${left} places`);
      return `<label class="rmrx-slot" data-st="${st}"><input type="radio" name="time" value="${t}" ${d.time === t ? 'checked' : ''} aria-describedby="slot-${t.replace(':', '')}">
        <b>${t}</b><small id="slot-${t.replace(':', '')}">${esc(sub)}</small></label>`;
    }).join('');
    const selState = d.time && S.online ? slotState(d.day, d.svc, d.time, d.pax, d.editId) : null;
    let alt = '';
    const res = S.result;
    if (res && res.kind === 'alt') alt = altPanel(res.reason, res.alts);
    else if (selState && !bookable(selState)) alt = altPanel(selState, alternatives(d));
    const err = S.formErr;
    const field = (name, label, attrs, hint) => `<label class="rmrx-field"><span>${label}</span>
      <input id="f-${name}" name="${name}" ${attrs} ${err && err.field === name ? 'aria-invalid="true" aria-describedby="formErr"' : ''}>${hint ? `<small>${hint}</small>` : ''}</label>`;
    return `<section class="rmrx-pane" aria-labelledby="h1">
      ${head(editing ? 'Modifier la réservation' : 'Nouvelle réservation', `<span class="rmemp-chip h">${ic('utensils')}Restaurant de l’hôtel</span>`)}
      <form class="rmrx-form" data-form="book" novalidate aria-busy="${S.checking}">
        <div class="rmrx-cols">
          ${field('name', 'Nom du client', `type="text" autocomplete="off" value="${esc(d.name)}" required`)}
          ${field('room', 'Chambre', `type="text" inputmode="numeric" autocomplete="off" maxlength="3" value="${esc(d.room)}" required`, '3 chiffres, ex. 118')}
          <div class="rmrx-field"><span id="paxL">Couverts</span>
            <div class="rmrx-step" role="group" aria-labelledby="paxL">
              <button type="button" class="rmemp-btn" data-act="pax" data-d="-1" aria-label="Retirer un couvert" ${d.pax <= 1 ? 'disabled' : ''}>${ic('minus')}</button>
              <output id="paxOut" aria-live="polite">${plural(d.pax, 'couvert')}</output>
              <button type="button" class="rmemp-btn" data-act="pax" data-d="1" aria-label="Ajouter un couvert" ${d.pax >= 12 ? 'disabled' : ''}>${ic('plus')}</button>
            </div><small>Au-delà de 12 : groupe à traiter avec le restaurant.</small></div>
        </div>
        <fieldset class="rmrx-fs"><legend>Jour</legend><div class="rmrx-pills">${days}</div></fieldset>
        <fieldset class="rmrx-fs"><legend>Service</legend><div class="rmrx-pills">${svcs}</div></fieldset>
        <fieldset class="rmrx-fs"><legend>Créneau · ${esc(SERVICES[d.svc].label)} ${esc(DAYS[d.day].rel)} pour ${plural(d.pax, 'couvert')}</legend>
          <div class="rmrx-slots">${slots}</div>
          <p class="rmrx-legend"><span data-st="ok"></span>Disponible <span data-st="few"></span>Dernières places <span data-st="full"></span>Indisponible</p>
        </fieldset>
        ${alt}
        <label class="rmrx-field"><span>Note pour le restaurant <i>(facultatif)</i></span><textarea name="note" rows="2" maxlength="140">${esc(d.note)}</textarea></label>
        <p class="rmrx-form-err" id="formErr" role="alert" ${err ? '' : 'hidden'}>${err ? `${ic('circle-exclamation-point')}<span>${esc(err.msg)}</span>` : ''}</p>
        <div class="rmrx-row">
          <button type="button" class="rmemp-btn" data-act="view" data-v="suivi">${ic('arrow-left')}<span>${editing ? 'Abandonner' : 'Retour au suivi'}</span></button>
          <button type="submit" class="rmemp-btn p" ${canWrite() && !S.checking ? '' : 'disabled'}>${S.checking ? ic('refresh-cw', 'rmrx-spin') + '<span>Vérification de la disponibilité…</span>' : ic('check') + `<span>${editing ? 'Enregistrer la modification' : 'Vérifier et réserver'}</span>`}</button>
        </div>
        ${canWrite() ? '' : '<p class="rmrx-hint">Réservation impossible hors connexion : la disponibilité doit être confirmée par le serveur.</p>'}
      </form>
    </section>`;
  }
  function altPanel(reason, alts) {
    const why = {
      full: 'Ce créneau est complet.', short: 'Pas assez de places sur ce créneau pour ce nombre de couverts.',
      hold: 'Ce créneau est momentanément bloqué par une autre prise de réservation.', race: 'Ce créneau vient d’être complété depuis un autre poste.'
    }[reason] || 'Ce créneau n’est pas disponible.';
    return `<div class="rmrx-alt" role="region" aria-labelledby="altH">
      <p class="rmemp-alert w">${ic('calendar-clock')}<span><b id="altH">${esc(why)}</b>${alts.length ? 'Propositions disponibles pour le même nombre de couverts :' : 'Aucune alternative proche : proposez un autre jour ou prévenez le restaurant.'}</span></p>
      ${alts.length ? `<ul class="rmrx-alt-l">${alts.map((a) => `<li><button type="button" class="rmemp-btn" data-act="alt" data-d="${a.day}" data-v="${a.time}" data-k="${a.svc}">${ic('clock-3')}<span><b>${a.time}</b> ${a.day === S.draft.day ? '· même service' : '· ' + esc(DAYS[a.day].rel)}</span></button></li>`).join('')}</ul>` : ''}
    </div>`;
  }

  /* Disponibilités */
  function viewDispo() {
    const fill = fillKey !== S.availDay;
    fillKey = S.availDay;
    let order = 0;
    const days = DAYS.map((x) => `<button type="button" data-act="aday" data-v="${x.id}" aria-pressed="${S.availDay === x.id}">${esc(x.short)}</button>`).join('');
    const block = (svc) => {
      const rows = SERVICES[svc].slots.map((t) => {
        const st = S.online ? slotState(S.availDay, svc, t, S.availPax) : 'stale';
        if (st === 'past') return '';
        const left = remaining(S.availDay, svc, t);
        const pct = Math.round((1 - left / CAPACITY) * 100);
        return `<li class="rmrx-av-row" data-st="${st}">
          <span class="rmrx-av-t">${t}</span>
          <span class="rmrx-meter" role="img" aria-label="${CAPACITY - left} couverts réservés sur ${CAPACITY}"><span style="width:${pct}%;--i:${order++}"></span></span>
          <span class="rmrx-av-s">${st === 'stale' ? 'À revérifier' : st === 'hold' ? SLOT_LABEL.hold : `${left} / ${CAPACITY} libres`}</span>
          ${bookable(st) ? `<button type="button" class="rmemp-btn" data-act="book" data-d="${S.availDay}" data-k="${svc}" data-v="${t}" ${canWrite() ? '' : 'disabled'}>${ic('calendar-plus')}<span>Réserver</span><span class="rmrx-sr"> ${t}</span></button>` : `<span class="rmemp-chip ${st === 'stale' ? 'w' : 'al'}">${esc(st === 'stale' ? 'Hors ligne' : SLOT_LABEL[st])}</span>`}
        </li>`;
      }).join('');
      return `<div class="rmrx-group"><h2 class="rmemp-h3">${ic(SERVICES[svc].icon)}${SERVICES[svc].label}</h2>${rows ? `<ul class="rmrx-av-list">${rows}</ul>` : '<p class="rmrx-hint rmrx-left">Service terminé pour aujourd’hui.</p>'}</div>`;
    };
    return `<section class="rmrx-pane" aria-labelledby="h1">
      ${head('Disponibilités du restaurant', `<span class="rmemp-chip w">${ic('refresh-cw')}${S.online ? `Actualisé ${esc(S.lastSync)}` : 'À revérifier'}</span>`)}
      <div class="rmrx-tools">
        <div class="rmrx-seg" role="group" aria-label="Jour">${days}</div>
        <div class="rmrx-step rmrx-step-s" role="group" aria-labelledby="apaxL"><span id="apaxL" class="rmrx-sr">Couverts</span>
          <button type="button" class="rmemp-btn" data-act="apax" data-d="-1" aria-label="Retirer un couvert" ${S.availPax <= 1 ? 'disabled' : ''}>${ic('minus')}</button>
          <output aria-live="polite">Pour ${plural(S.availPax, 'couvert')}</output>
          <button type="button" class="rmemp-btn" data-act="apax" data-d="1" aria-label="Ajouter un couvert" ${S.availPax >= 12 ? 'disabled' : ''}>${ic('plus')}</button></div>
      </div>
      <p class="rmrx-foot">${ic('info')}<span>Places en couverts par créneau de 15 minutes, calculées par le moteur de réservation existant. L’organisation de la salle reste au restaurant.</span></p>
      <div class="rmrx-dispo${fill ? ' rmrx-fill' : ''}">${block('dej')}${block('din')}</div>
    </section>`;
  }

  /* Notifications */
  function viewNotifs() {
    return `<section class="rmrx-pane" aria-labelledby="h1">
      ${head('Notifications', `<span class="rmemp-chip w">${ic('bell')}Essentielles uniquement</span>`)}
      <p class="rmrx-foot">${ic('info')}<span>Confirmations, annulations, changements d’heure décidés par le restaurant, arrivées des clients et saturation d’un service. Aucun détail d’organisation de la salle.</span></p>
      <ul class="rmrx-notifs">${S.notifs.map((n) => `<li data-unread="${n.unread || n.fresh}" data-kind="${n.kind}">
        <span class="rmrx-n-ic">${ic(NOTIF_ICON[n.kind])}</span>
        <span class="rmrx-n-t">${esc(n.text)}<small>${esc(n.at)}${n.unread || n.fresh ? ' · nouvelle' : ''}</small></span>
      </li>`).join('')}</ul>
    </section>`;
  }

  /* Refus d'accès */
  function viewDenied() {
    const d = DENY[S.deny];
    const closed = d.closes;
    return `<section class="rmrx-card rmrx-narrow" aria-labelledby="h1">
      <span class="rmrx-badge err">${ic('shield')}Accès refusé · ${esc(d.code)}</span>
      <h1 id="h1" class="rmrx-h1" tabindex="-1">${esc(d.title)}</h1>
      <p class="rmrx-lead">${esc(d.text)}</p>
      <p class="rmemp-alert i">${ic('info')}<span><b>Décision du serveur</b>Le refus est rendu par le serveur pour chaque appel, même ouvert par un lien direct. Masquer un bouton ne suffit pas. Simulé dans cette maquette.</span></p>
      ${closed
        ? `<button type="button" class="rmemp-btn p" data-act="switch">${ic('users')}<span>Revenir au choix du profil</span></button>`
        : `<button type="button" class="rmemp-btn p" data-act="back-app">${ic('arrow-left')}<span>Retour à mes réservations</span></button>`}
    </section>`;
  }

  /* ——— Actions ——— */
  function deny(kind) {
    S.deny = kind;
    if (DENY[kind].closes) { S.session = null; S.profileId = null; }
    if (dlg().open) dlg().close();
    go('denied');
  }
  function readForm() {
    const f = app().querySelector('form[data-form="book"]');
    if (!f) return;
    S.draft.name = f.name.value; S.draft.room = f.room.value; S.draft.note = f.note.value;
  }
  function submitBooking() {
    readForm();
    const d = S.draft;
    S.result = null; S.formErr = null;
    if (!S.online) return;
    if (S.revoked) { deny('revoked'); return; }
    if (!d.name.trim()) { S.formErr = { field: 'name', msg: 'Renseignez le nom du client.' }; render('#f-name'); return; }
    if (!/^\d{3}$/.test(d.room.trim())) { S.formErr = { field: 'room', msg: 'Indiquez un numéro de chambre à 3 chiffres.' }; render('#f-room'); return; }
    if (!d.time) { S.formErr = { field: 'time', msg: 'Choisissez un créneau.' }; render('[name="time"]'); return; }
    const st = slotState(d.day, d.svc, d.time, d.pax, d.editId);
    if (!bookable(st)) { S.result = { kind: 'alt', reason: st, alts: alternatives(d) }; render('#altH'); return; }
    const c = roomConflict(d);
    if (c) { S.formErr = { field: 'room', msg: `La chambre ${d.room} a déjà une réservation au ${SERVICES[c.svc].label.toLowerCase()} ${DAYS[c.day].rel} (${c.time}, ${c.name}). Modifiez celle-ci plutôt que d’en créer une seconde.` }; render('#f-room'); return; }
    S.checking = true; render('[type="submit"]');
    setTimeout(() => {
      S.checking = false;
      if (slotKey(d.day, d.svc, d.time) === RACE && !S.raced) {
        S.raced = true; S.remain[d.day][d.svc][SERVICES[d.svc].slots.indexOf(d.time)] = 0;
        S.result = { kind: 'alt', reason: 'race', alts: alternatives(d) };
        if (S.view === 'new' && S.screen === 'app') render('#altH');
        return;
      }
      commit(d);
    }, 700);
  }
  function adjust(day, svc, time, delta) { S.remain[day][svc][SERVICES[svc].slots.indexOf(time)] += delta; }
  function commit(d) {
    const when = `${DAYS[d.day].rel} ${d.time}`;
    let id = d.editId;
    if (id) {
      const r = S.reservations.find((x) => x.id === id);
      adjust(r.day, r.svc, r.time, r.pax);
      Object.assign(r, { name: d.name.trim(), room: d.room.trim(), pax: d.pax, day: d.day, svc: d.svc, time: d.time, note: d.note.trim(), status: 'confirmed' });
      S.notifs.unshift({ id: 'n' + (S.seq += 1), at: NOW, kind: 'confirmed', unread: true, text: `Modification confirmée : ${r.name} (ch. ${r.room}), ${plural(r.pax, 'couvert')}, ${when}.` });
    } else {
      id = 'r' + (S.seq += 1);
      S.reservations.push({ id, day: d.day, svc: d.svc, time: d.time, name: d.name.trim(), room: d.room.trim(), pax: d.pax, status: 'confirmed', note: d.note.trim() });
      S.notifs.unshift({ id: 'n' + (S.seq += 1), at: NOW, kind: 'confirmed', unread: true, text: `Réservation confirmée : ${d.name.trim()} (ch. ${d.room.trim()}), ${plural(d.pax, 'couvert')}, ${when}.` });
    }
    adjust(d.day, d.svc, d.time, -d.pax);
    S.highlight = id; S.filter = d.day === 0 ? 'today' : d.day === 1 ? 'tomorrow' : 'all'; S.q = '';
    S.draft = blankDraft();
    if (S.screen === 'app') setView('suivi', `#res-${id}`);
    const el = app().querySelector(`#res-${id}`); if (el) { el.tabIndex = -1; el.focus(); }
    toast(`${d.editId ? 'Modification enregistrée' : 'Réservation confirmée'} · le restaurant est prévenu.`);
  }

  /* Dialogues (annulation, prévenir le restaurant) */
  const dlg = () => $('#dlg');
  let dlgReturn = null;
  function openDialog(html, onSubmit) {
    const d = dlg();
    dlgReturn = document.activeElement;
    d.innerHTML = html;
    d.onsubmit = (ev) => { ev.preventDefault(); const sub = ev.submitter; d.close(); if (sub && sub.value === 'ok') onSubmit(new FormData(ev.target)); };
    d.showModal();
    const first = d.querySelector('[autofocus]') || d.querySelector('button');
    if (first) first.focus();
  }
  dlg().addEventListener('close', () => {
    const r = dlgReturn; dlgReturn = null;
    if (r && document.contains(r)) r.focus();
    else { const h = $('#h1'); if (h) h.focus(); }
  });
  function askCancel(r) {
    openDialog(`<form method="dialog" class="rmrx-dlg-in">
      <h2 id="dlgTitle" class="rmemp-h">Annuler la réservation ?</h2>
      <p>${esc(r.name)} · ch. ${esc(r.room)} · ${plural(r.pax, 'couvert')} · ${esc(SERVICES[r.svc].label.toLowerCase())} ${esc(DAYS[r.day].rel)} ${esc(r.time)}.</p>
      <p class="rmrx-hint rmrx-left">Le restaurant est prévenu et les places sont libérées pour d’autres clients.</p>
      <div class="rmrx-row"><button class="rmemp-btn" value="no" autofocus>Garder</button><button class="rmemp-btn rmrx-danger-p" value="ok">${ic('calendar-x')}<span>Annuler la réservation</span></button></div>
    </form>`, () => {
      if (!S.online) return;
      if (S.revoked) { deny('revoked'); return; }
      r.status = 'cancelled'; adjust(r.day, r.svc, r.time, r.pax);
      S.notifs.unshift({ id: 'n' + (S.seq += 1), at: NOW, kind: 'cancelled', unread: true, text: `Annulation enregistrée : ${r.name} (ch. ${r.room}), ${DAYS[r.day].rel} ${r.time}.` });
      dlgReturn = null; render('#h1'); toast(`Réservation de ${r.name} annulée · le restaurant est prévenu.`);
    });
  }
  function askNotify(r) {
    const opts = ['Arrivée en retard', 'Allergie ou régime', 'Occasion particulière', 'Autre demande'];
    openDialog(`<form method="dialog" class="rmrx-dlg-in">
      <h2 id="dlgTitle" class="rmemp-h">Prévenir le restaurant</h2>
      <p>${esc(r.name)} · ch. ${esc(r.room)} · ${esc(r.time)}</p>
      <fieldset class="rmrx-fs"><legend>Motif</legend><div class="rmrx-pills">${opts.map((o, i) => `<label class="rmrx-pill"><input type="radio" name="why" value="${esc(o)}" ${i === 0 ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div></fieldset>
      <label class="rmrx-field"><span>Message <i>(facultatif)</i></span><textarea name="msg" rows="2" maxlength="140"></textarea></label>
      <div class="rmrx-row"><button class="rmemp-btn" value="no">Fermer</button><button class="rmemp-btn p" value="ok">${ic('send')}<span>Envoyer</span></button></div>
    </form>`, (fd) => {
      if (!S.online) return;
      if (S.revoked) { deny('revoked'); return; }
      toast(`Message « ${fd.get('why')} » transmis au restaurant pour ${r.name} (simulation).`);
    });
  }

  function lockSession() {
    if (!S.session || S.screen !== 'app') return;
    S.profileId = S.session.id; go('locked'); toast('Session verrouillée.');
  }
  function switchUser() {
    const n = S.session && profile(S.session.id);
    S.session = null; S.profileId = null; S.deny = null; S.space = 'reception';
    go('home'); if (n) toast(`Session de ${n.name} fermée.`);
  }

  /* ——— Événements ——— */
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || !app().contains(b) || b.disabled) return;
    const act = b.dataset.act;
    const res = b.dataset.id ? S.reservations.find((r) => r.id === b.dataset.id) : null;
    switch (act) {
      case 'space': S.space = b.dataset.v; render(); break;
      case 'pick':
        if (b.getAttribute('aria-disabled') === 'true') { toast('Profil verrouillé temporairement après trop d’essais.'); break; }
        S.profileId = b.dataset.id; go('pin'); break;
      case 'digit': pushDigit(b.dataset.d); break;
      case 'erase': pinBuffer = pinBuffer.slice(0, -1); render(); break;
      case 'home': S.profileId = null; go('home'); break;
      case 'lock': lockSession(); break;
      case 'switch': switchUser(); break;
      case 'view':
        if (b.dataset.v === 'new' && S.view !== 'new') { S.draft = blankDraft(); }
        S.highlight = null; setView(b.dataset.v); break;
      case 'filter': S.filter = b.dataset.v; S.highlight = null; render(); break;
      case 'edit':
        if (S.revoked) { deny('revoked'); break; }
        S.draft = { editId: res.id, name: res.name, room: res.room, pax: res.pax, day: res.day, svc: res.svc, time: res.time, note: res.note };
        setView('new'); break;
      case 'cancel': if (S.revoked) { deny('revoked'); break; } askCancel(res); break;
      case 'notify': askNotify(res); break;
      case 'pax': readForm(); S.draft.pax = Math.min(12, Math.max(1, S.draft.pax + +b.dataset.d)); S.result = null; render(); break;
      case 'alt': readForm(); Object.assign(S.draft, { day: +b.dataset.d, svc: b.dataset.k, time: b.dataset.v }); S.result = null; S.formErr = null;
        render(`[name="time"][value="${b.dataset.v}"]`); toast(`Créneau ${b.dataset.v} sélectionné, ${DAYS[+b.dataset.d].rel}.`); break;
      case 'aday': S.availDay = +b.dataset.v; render(); break;
      case 'apax': S.availPax = Math.min(12, Math.max(1, S.availPax + +b.dataset.d)); render(); break;
      case 'book': S.draft = Object.assign(blankDraft(), { day: +b.dataset.d, svc: b.dataset.k, time: b.dataset.v, pax: S.availPax }); setView('new', '#f-name'); break;
      case 'back-app': S.deny = null; go('app'); break;
      default: break;
    }
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (!app().contains(el) || !el.form || el.form.dataset.form !== 'book' || el.type !== 'radio') return;
    readForm();
    if (el.name === 'day') { S.draft.day = +el.value; S.draft.time = null; }
    if (el.name === 'svc') { S.draft.svc = el.value; S.draft.time = null; }
    if (el.name === 'time') S.draft.time = el.value;
    S.result = null; S.formErr = null; render();
  });
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'q') { S.q = ev.target.value; render(); }
  });
  document.addEventListener('submit', (ev) => {
    const f = ev.target.closest('form[data-form="book"]');
    if (!f) return;
    ev.preventDefault(); submitBooking();
  });
  document.addEventListener('keydown', (ev) => {
    if (dlg().open) return;
    if (!app().contains(document.activeElement) && document.activeElement !== document.body) return;
    const pinScreen = S.screen === 'pin' || S.screen === 'locked';
    if (pinScreen && /^[0-9]$/.test(ev.key)) { ev.preventDefault(); pushDigit(ev.key); return; }
    if (pinScreen && ev.key === 'Backspace') { ev.preventDefault(); pinBuffer = pinBuffer.slice(0, -1); render('.rmemp-key:not([disabled])'); return; }
    if (ev.key === 'Escape' && S.screen === 'pin') { ev.preventDefault(); S.profileId = null; go('home'); return; }
    if (S.screen === 'app' && ev.altKey && (ev.key === 'v' || ev.key === 'V')) { ev.preventDefault(); lockSession(); return; }
    if (S.screen === 'app' && ev.altKey && (ev.key === 'n' || ev.key === 'N') && canWrite()) { ev.preventDefault(); S.draft = blankDraft(); setView('new', '#f-name'); return; }
    const tab = ev.target.closest && ev.target.closest('[role="tab"]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
      ev.preventDefault();
      const ids = SPACES.map((s) => s.id); let i = ids.indexOf(S.space);
      i = ev.key === 'Home' ? 0 : ev.key === 'End' ? ids.length - 1 : (i + (ev.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
      S.space = ids[i]; render('#tab-' + ids[i]);
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pinBuffer = ''; });
  setInterval(() => {
    const ids = Object.keys(S.lockedUntil);
    if (!ids.length) return;
    if (['home', 'pin', 'locked'].includes(S.screen)) render();
    ids.forEach((id) => { if (S.lockedUntil[id] <= Date.now() - 1500) delete S.lockedUntil[id]; });
  }, 1000);

  /* ——— Commandes de la maquette ——— */
  function wireLab() {
    $('#labFrame').addEventListener('change', (e) => { $('#stage').dataset.frame = e.target.value; });
    $('#labTheme').addEventListener('change', (e) => {
      if (e.target.value === 'auto') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', e.target.value);
    });
    $('#labNet').addEventListener('click', (e) => {
      S.online = !S.online; e.currentTarget.setAttribute('aria-pressed', String(!S.online));
      e.currentTarget.textContent = S.online ? 'Couper la connexion' : 'Rétablir la connexion';
      if (S.online) { S.lastSync = '12:21'; toast('Connexion rétablie. Disponibilités resynchronisées.'); }
      pinBuffer = ''; render(false);
    });
    $('#labNotif').addEventListener('click', () => {
      const r = S.reservations.find((x) => x.id === 'r4');
      if (r.time === '20:30' && r.status !== 'cancelled') {
        adjust(r.day, r.svc, r.time, r.pax); r.time = '20:45'; r.status = 'moved'; adjust(r.day, r.svc, r.time, -r.pax);
        S.notifs.unshift({ id: 'n' + (S.seq += 1), at: NOW, kind: 'moved', unread: true, text: 'Le restaurant décale Mme Okafor (ch. 207) de 20:30 à 20:45. Pensez à prévenir la cliente.' });
      } else {
        S.notifs.unshift({ id: 'n' + (S.seq += 1), at: NOW, kind: 'arrived', unread: true, text: 'Le restaurant a accueilli M. et Mme Petit (ch. 118), 2 couverts.' });
        const p = S.reservations.find((x) => x.id === 'r1'); if (p.status === 'confirmed') p.status = 'arrived';
      }
      if (S.screen === 'app') render(false);
      toast(`Nouvelle notification : ${S.notifs[0].text}`);
    });
    $('#labDenyGo').addEventListener('click', () => {
      const k = $('#labDeny').value;
      if (k === 'role') { S.profileId = null; deny('role'); return; }
      if (!S.session || !['app', 'denied'].includes(S.screen)) { toast('Ouvrez d’abord une session Réception (PIN 2580) pour simuler ce refus.'); return; }
      if (k === 'revoked') { S.revoked = true; toast('Droits retirés côté serveur (simulation) : la prochaine action sera refusée.'); return; }
      deny(k);
    });
    $('#labReset').addEventListener('click', () => {
      S = initial(); pinBuffer = ''; pinError = '';
      ['labFrame', 'labTheme'].forEach((id) => { $('#' + id).value = 'auto'; });
      $('#stage').dataset.frame = 'auto'; document.documentElement.removeAttribute('data-theme');
      const n = $('#labNet'); n.setAttribute('aria-pressed', 'false'); n.textContent = 'Couper la connexion';
      if (dlg().open) dlg().close();
      go('home');
    });
  }

  function start() { wireLab(); render(false); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  // Exposé uniquement pour les preuves automatisées de la maquette.
  window.__rmrxDemo = { state: () => ({ screen: S.screen, view: S.view, online: S.online, session: S.session && { ...S.session }, deny: S.deny,
    reservations: S.reservations.map((r) => ({ ...r })), unread: unread() }) };
})();
