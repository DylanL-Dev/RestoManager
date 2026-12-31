// RM-ADD-CLIENT-UX — écran « Ajouter un client » (Restaurant) : montage DOM.
// Modèle : ./add-client-model.mjs. Styles : ./add-client.css (classes `rmac-`, jetons `--rmds-*`).
// Mentions : champ partagé ui/live-floor/lf-guest-mentions-ui.mjs (même contrat que la Réception).
//
// Le module n'appelle aucune RPC lui-même. Contrat de l'adaptateur (voir add-client-adapter.mjs) :
//   services(date)                 -> [{ key, label, enabled }]
//   slotTimes(date, service)       -> ['19:00', …]
//   evaluateSlots({ date, service, guests, kind, room, times }, { signal })
//                                  -> Promise<[{ time, state, limited?, rush? }]>
//   holdTable?({ date, time, guests, kind, room }, { signal }) -> Promise<{ label } | null>
//   isHeld?({ date, time, guests })-> boolean : maintien réel et encore valable, relu à chaque seconde
//   syncing?()                     -> boolean : synchronisation en cours, ni refus ni hors connexion
//   heldLocally?({ date, time, guests }) -> boolean : maintien encore dans son délai, preuve en cours de relecture
//   releaseTable?()                -> libère le maintien (jour, service ou couverts changés, départ)
//   chooseTable?()                 -> Promise<{ label } | null> : choix manuel existant
//   blocked?()                     -> '' ou le motif qui interdit l'enregistrement
//   mentions?                      -> { available: boolean|null, reason: string }
//   submit(request)                -> Promise<{ ok: true, notice? } | { ok: false, message, suggestedTime? }>
import { alertFor, buildRequest, contextKey, createState, evaluationContext, guestsLabel, infoSummary, QUICK_GUESTS, quickDays, recap, reduce, shortDayLabel, SLOT_LEGEND, slotView, VERDICT_MAX_AGE, verdictFor, visibleSlots } from './add-client-model.mjs?v=rmac7';
import { hasMentions } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
import { bindMentionsFieldset, mentionsFieldsetHTML } from '../live-floor/lf-guest-mentions-ui.mjs?v=rm05b-lf382';
import { esc, lfxIcon } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';

const SVG = body => `<svg class="rmac-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
const ICONS = {
  back: SVG('<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>'),
  hotel: SVG('<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/>'),
  user: SVG('<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>'),
  table: SVG('<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>'),
};
const reduceMotion = win => win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const pressed = on => ` aria-pressed="${on ? 'true' : 'false'}"`;

/** Attente maximale d'un verdict après un clic. Au-delà, refus motivé : rien n'est envoyé. */
const VERDICT_WAIT = 8000;
/**
 * Affichage pendant une relecture : le dernier état connu reste à l'écran au plus ce délai, le temps que la
 * synchronisation réponde. Il ne vaut jamais verdict (`evaluation` est vidée) et ne retarde aucun refus :
 * complet, chambre prise, fermé, hors connexion et perte de droits s'affichent dès leur réception.
 */
const SETTLE = 2500, SLOW = 900;
const TRANSIENT = new Set(['pending', 'stale', 'unknown']);

export function mountAddClient(root, { adapter, today, initial = {}, onDone = () => {}, onCancel = null, onBack = null, onStateChange = () => {}, clock = () => Date.now(), roomDelay = 300, notice: firstNotice = '' } = {}) {
  if (!root) throw new TypeError('root is required');
  if (!adapter || typeof adapter.evaluateSlots !== 'function' || typeof adapter.submit !== 'function') throw new TypeError('adapter.evaluateSlots and adapter.submit are required');
  const doc = root.ownerDocument, win = doc.defaultView;
  // « Pour le service » : replié sur téléphone et tablette, ouvert sur PC (maquettes).
  let state = { ...createState({ today, ...initial }), infoOpen: initial.infoOpen ?? win?.matchMedia?.('(min-width: 1024px)').matches === true };
  let slots = [], slotsStatus = 'idle', evaluation = null, table = null, held = false, busy = false, errors = {}, failure = '', notice = firstNotice;
  let request = null, tableRequest = null, roomTimer = null, destroyed = false;
  let waiting = false, loose = []; // clic en attente d'un verdict ; lectures à signaler
  let known = new Map(), knownScope = '', unsureSince = 0, unsureTimer = null, softError = false; // affichage seulement
  let saved = false; // une vue n'enregistre qu'une réservation ; la suivante part d'un nouvel écran
  const id = 'rmac' + Math.random().toString(36).slice(2, 8);
  const mentionsReady = () => adapter.mentions?.available === true;

  root.classList.add('rmac');
  root.innerHTML = `
<div class="rmac-head">
 ${onBack ? `<button type="button" class="rmac-back" data-act="back" aria-label="Retour">${ICONS.back}</button>` : ''}
 <h1 class="rmac-title">Ajouter un client</h1>
</div>
<div class="rmac-layout">
 <form class="rmac-form" novalidate>
  <section class="rmac-card" aria-labelledby="${id}-who">
   <h2 class="rmac-step" id="${id}-who">1 · Qui</h2>
   <div class="rmac-who">
    <div class="rmac-seg" role="group" aria-label="Type de client" data-r="kind"></div>
    <div class="rmac-who-fields">
     <label class="rmac-field rmac-room" data-r="room"><span>Chambre</span><input name="room" autocomplete="off" autocapitalize="characters" placeholder="Ex. : 225" aria-describedby="${id}-err-room"><small class="rmac-err" id="${id}-err-room"></small></label>
     <label class="rmac-field"><span>Nom <em data-r="nameopt">(facultatif)</em></span><input name="name" autocomplete="off" placeholder="Nom du client" aria-describedby="${id}-err-name"><small class="rmac-err" id="${id}-err-name"></small></label>
    </div>
   </div>
  </section>
  <section class="rmac-card rmac-when" aria-labelledby="${id}-when">
   <div class="rmac-when-col">
    <h2 class="rmac-step" id="${id}-when">2 · Quand</h2>
    <div class="rmac-days" role="group" aria-label="Jour" data-r="days"></div>
   </div>
   <div class="rmac-when-col">
    <h2 class="rmac-step" id="${id}-guests">Combien</h2>
    <div class="rmac-guests" role="group" aria-labelledby="${id}-guests" data-r="guests"></div>
    <label class="rmac-field rmac-exact" data-r="exact" hidden><span>Nombre exact de couverts</span><input name="exact" type="number" inputmode="numeric" min="8" max="50" aria-describedby="${id}-err-guests"></label>
    <small class="rmac-err" id="${id}-err-guests"></small>
   </div>
  </section>
  <section class="rmac-card" aria-labelledby="${id}-slot">
   <div class="rmac-slot-head">
    <h2 class="rmac-step" id="${id}-slot">3 · Créneau <span class="rmac-hint" data-r="for"></span></h2>
    <div class="rmac-pills" role="group" aria-label="Service" data-r="services"></div>
   </div>
   <div class="rmac-slots" data-r="slots" aria-live="polite"></div>
   <p class="rmac-hint">${esc(SLOT_LEGEND)}</p>
   <button type="button" class="rmac-more" data-act="more" data-r="more" hidden></button>
   <small class="rmac-err" id="${id}-err-time"></small>
  </section>
  <section class="rmac-card rmac-table" data-r="table" aria-live="polite" hidden></section>
  <section class="rmac-card rmac-info" aria-labelledby="${id}-info">
   <button type="button" class="rmac-info-toggle" data-act="info" aria-expanded="false" aria-controls="${id}-info-body">
    <span><span class="rmac-step" id="${id}-info">4 · Pour le service</span><span class="rmac-info-sum" data-r="infosum"></span></span>
    <span class="rmac-link" data-r="infolabel">Ajouter</span>
   </button>
   <div class="rmac-info-body" id="${id}-info-body" data-r="info">
    <label class="rmac-field"><span>Allergies signalées</span><textarea name="allergies" rows="2" placeholder="Ex. : fruits à coque, à confirmer avec la cuisine" aria-describedby="${id}-err-allergies"></textarea><small class="rmac-err" id="${id}-err-allergies"></small></label>
    <div data-r="mentions"></div>
    <label class="rmac-field"><span>Demandes et notes</span><textarea name="notes" rows="2" placeholder="Ex. : anniversaire, près de la fenêtre, chaise bébé" aria-describedby="${id}-err-notes"></textarea><small class="rmac-err" id="${id}-err-notes"></small></label>
   </div>
  </section>
 </form>
 <aside class="rmac-recap" aria-label="Récapitulatif">
  <h2 class="rmac-step rmac-wide">Récapitulatif</h2>
  <dl class="rmac-rows rmac-wide" data-r="rows"></dl>
  <div class="rmac-compact"><strong data-r="main"></strong><small data-r="sub"></small></div>
  <div data-r="alert"></div>
  <button type="button" class="rmac-submit" data-act="submit">Ajouter la réservation</button>
  ${onCancel ? '<button type="button" class="rmac-cancel rmac-wide" data-act="cancel">Annuler la saisie</button>' : ''}
 </aside>
</div>`;

  const $ = sel => root.querySelector(sel);
  const R = name => root.querySelector(`[data-r="${name}"]`);
  const form = $('.rmac-form');
  // Champs déjà saisis par l'intégrateur (brouillon) : remis dans le formulaire.
  for (const name of ['name', 'room', 'allergies', 'notes']) form.elements[name].value = state[name];

  let unbindMentions=()=>{},mentionsKey=null;
  function refreshMentions(){
    if(destroyed)return;
    const ready=mentionsReady(),note=ready?'':adapter.mentions?.reason??'',key=JSON.stringify([ready,note]);
    if(key===mentionsKey)return;
    mentionsKey=key;unbindMentions();
    R('mentions').innerHTML=mentionsFieldsetHTML(state.mentions,{idPrefix:id+'-m',disabled:!ready,note});
    unbindMentions=bindMentionsFieldset(R('mentions'),{onChange:m=>{if(mentionsReady())set({type:'mentions',value:m});}});return true;
  }
  refreshMentions();

  /**
   * Un contrôle atteint au clavier reste au-dessus du récapitulatif collé en bas. Calculé sur le recouvrement réel :
   * selon sa version, Chromium ignore `scroll-margin` quand le contrôle est déjà dans la fenêtre.
   * Une seule correction en attente, toujours pour le contrôle actif, et sans animation : un second défilement doux
   * remplacerait le premier. Revue quand le défilement du navigateur s'arrête et quand le récapitulatif change de taille ;
   * terminée dès que le focus part, que la personne fait défiler elle-même ou que l'écran se ferme.
   */
  let kept = null, keptFrame = 0, tabbed = false, aimed = null, pressing = false, pressTimer = null;
  const unkeep = () => { kept = null; win?.cancelAnimationFrame?.(keptFrame); };
  const uncover = () => {
    if (!kept) return;
    if (destroyed || doc.activeElement !== kept) return unkeep();
    const a = (kept.closest('.rmac-cal') ?? kept).getBoundingClientRect(), b = $('.rmac-recap').getBoundingClientRect();
    if (a.top >= b.bottom || a.left >= b.right || a.right <= b.left) return;
    // Trop grand pour la place libre : son début est calé en haut. Sinon il passe au-dessus, ou redescend s'il est coupé en haut.
    const over = a.bottom + 12 - b.top, by = a.height + 12 > b.top ? a.top : over > 0 ? over : a.top < 0 ? Math.max(a.top - 12, over) : 0;
    if (Math.abs(by) >= 1) win.scrollBy({ top: by, behavior: 'instant' });
  };
  const uncoverSoon = () => { if (!kept) return; win?.cancelAnimationFrame?.(keptFrame); keptFrame = win?.requestAnimationFrame?.(uncover); };
  // Champ date atteint par Maj+Tab : Chromium n'y applique pas `:focus-visible`, la dernière touche fait foi.
  // Champ activé au pointeur, directement ou par son libellé : il est déjà sous les yeux, même si `:focus-visible` s'y applique.
  const keep = event => {
    unkeep();
    if (event.target === aimed) return;
    aimed = null; pressing = false;
    if (tabbed || event.target.matches(':focus-visible')) { kept = event.target; uncoverSoon(); }
  };
  const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown']);
  const TEXT = 'textarea, input:not([type="checkbox"], [type="radio"])'; // ces touches y déplacent le curseur, pas la page
  const onKey = event => {
    tabbed = event.key === 'Tab'; if (tabbed) { aimed = null; pressing = false; }
    if (SCROLL_KEYS.has(event.key) && (event.key.startsWith('Page') || !event.target.matches?.(TEXT))) unkeep();
  };
  const onMove = event => {
    tabbed = false; unkeep();
    if (event.type !== 'pointerdown') return;
    clearTimeout(pressTimer); pressing = true;
    aimed = event.target.closest?.('label')?.control ?? event.target.closest?.('input, textarea, button') ?? null;
  };
  // Le marqueur ne dure que le geste, puis tant que le champ reste actif. Un libellé rend le focus juste après `click` ; sans `click` (appui long), délai court.
  const onRelease = event => {
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { pressing = false; if (doc.activeElement !== aimed) aimed = null; }, event.type === 'pointerup' ? 500 : 0);
  };
  // Fenêtre quittée : le champ reste l'élément actif, le marqueur aussi.
  const onLeave = event => { if (event.target === aimed && !pressing && doc.activeElement !== aimed) aimed = null; };
  form.addEventListener('focusin', keep);
  form.addEventListener('focusout', onLeave);
  for (const name of ['pointerup', 'pointercancel', 'click']) doc.addEventListener(name, onRelease, true);
  const recapSize = win?.ResizeObserver ? new win.ResizeObserver(uncoverSoon) : null;
  recapSize?.observe($('.rmac-recap'), { box: 'border-box' });
  win?.addEventListener?.('resize', uncoverSoon);
  doc.addEventListener('scrollend', uncoverSoon);
  for (const name of ['pointerdown', 'wheel', 'touchmove']) doc.addEventListener(name, onMove, { capture: true, passive: true });
  doc.addEventListener('keydown', onKey, true);
  const stopKeeping = () => {
    unkeep(); clearTimeout(pressTimer); recapSize?.disconnect(); win?.removeEventListener?.('resize', uncoverSoon); doc.removeEventListener('scrollend', uncoverSoon);
    for (const name of ['pointerdown', 'wheel', 'touchmove']) doc.removeEventListener(name, onMove, true);
    for (const name of ['pointerup', 'pointercancel', 'click']) doc.removeEventListener(name, onRelease, true);
    doc.removeEventListener('keydown', onKey, true);
  };

  /** N'écrit que ce qui change : un même contenu n'est ni reconstruit, ni annoncé de nouveau. */
  const written = new Map();
  function write(node, html) {
    if (written.get(node) === html) return false;
    written.set(node, html); node.innerHTML = html;
    return true;
  }
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const attr = (node, name, value) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
  function swap(region, html) {
    const node = R(region);
    if (written.get(node) === html) return;
    const key = doc.activeElement && node.contains(doc.activeElement) ? doc.activeElement.dataset.key : null;
    write(node, html);
    if (key) node.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
  }

  function views() { return slots.map(s => slotView(s, state.time)); }

  const syncing = () => adapter.syncing?.() === true;
  const settling = () => unsureSince !== 0 && clock() - unsureSince < SETTLE;
  /** Suit le début d'une incertitude ; à la fin du délai, l'état réel s'affiche même sans nouvelle réponse. */
  function track() {
    const scope = contextKey(state); // saisie complète, chambre et type de client compris
    if (scope !== knownScope) { knownScope = scope; known = new Map(); unsureSince = 0; }
    const unsure = syncing() || slotsStatus === 'loading' || softError || slots.some(s => TRANSIENT.has(s.state));
    if (unsure === (unsureSince !== 0)) return;
    clearTimeout(unsureTimer); unsureTimer = null;
    unsureSince = unsure ? clock() : 0;
    if (unsure) unsureTimer = setTimeout(() => { repaint(); unsureTimer = setTimeout(repaint, SETTLE - SLOW + 20); }, SLOW);
  }
  const repaint = () => { if (!destroyed) { renderSlots(); renderTable(); renderRecap(); } };
  /** Créneaux affichés : l'état lu, sauf pendant une relecture courte où le dernier état connu reste en place. */
  function displayed() {
    if (!settling() || !known.size) return slots;
    if (!slots.length) return softError || slotsStatus === 'loading' ? [...known.values()] : slots;
    return slots.map(s => (TRANSIENT.has(s.state) ? known.get(s.time) ?? s : s));
  }
  const shownViews = () => displayed().map(s => { const v = slotView(s, state.time); return v.key === 'pending' && v.time === state.time ? { ...v, selected: true } : v; });

  function renderChoices() {
    swap('kind', [['hotel', 'Client hôtel', ICONS.hotel], ['exterior', 'Extérieur', ICONS.user]].map(([k, label, icon]) =>
      `<button type="button" data-act="kind" data-value="${k}" data-key="kind-${k}"${pressed(state.kind === k)}>${icon}<span>${label}</span></button>`).join(''));
    R('room').hidden = state.kind !== 'hotel';
    R('nameopt').hidden = state.kind !== 'hotel';
    const days = quickDays(today);
    const custom = state.date && !days.some(d => d.date === state.date);
    swap('days', days.map(d => `<button type="button" data-act="date" data-value="${d.date}" data-key="day-${d.date}"${pressed(state.date === d.date)}><small>${esc(d.top)}</small><strong>${esc(d.day)}</strong></button>`).join('')
      + `<label class="rmac-cal${custom ? ' is-on' : ''}"><small>Autre date</small><strong>${custom ? esc(shortDayLabel(state.date)) : 'Choisir'}</strong><input type="date" name="day" data-key="day-cal" min="${esc(today)}" value="${custom ? esc(state.date) : ''}" aria-label="Choisir une autre date"></label>`);
    const big = state.guests > QUICK_GUESTS;
    swap('guests', Array.from({ length: QUICK_GUESTS + 1 }, (_, i) => i + 1).map(n => {
      const plus = n === QUICK_GUESTS + 1;
      return `<button type="button" data-act="guests" data-value="${plus ? Math.max(state.guests, n) : n}" data-key="g-${n}" aria-label="${plus ? '8 couverts ou plus' : guestsLabel(n)}"${pressed(plus ? big : state.guests === n)}>${plus ? '8+' : n}</button>`;
    }).join(''));
    R('exact').hidden = !big;
    if (big && form.elements.exact.value !== String(state.guests)) form.elements.exact.value = String(state.guests);
    const services = adapter.services?.(state.date) ?? [];
    swap('services', services.map(s => `<button type="button" data-act="service" data-value="${esc(s.key)}" data-key="s-${esc(s.key)}"${pressed(state.service === s.key)}${s.enabled ? '' : ' disabled'}>${esc(s.label)}</button>`).join(''));
  }

  function renderSlots() {
    track();
    const all = shownViews(), slow = unsureSince !== 0 && clock() - unsureSince >= SLOW;
    text(R('for'), slow && slotsStatus !== 'error' && all.length ? '· vérification en cours…' : '· places pour ' + guestsLabel(state.guests));
    const { shown, hidden } = visibleSlots(all, { showAll: state.showAllSlots || !win?.matchMedia?.('(max-width: 719px)').matches });
    let html = '';
    if (slotsStatus === 'loading' && !all.length) html = '<p class="rmac-hint">Vérification des créneaux…</p>';
    else if (slotsStatus === 'error' && !all.length) html = '<p class="rmac-hint" role="alert">Vérification impossible. <button type="button" class="rmac-link" data-act="retry">Réessayer</button></p>';
    else if (!all.length) html = '<p class="rmac-hint">Aucun créneau ouvert pour ce service.</p>';
    if (html) swap('slots', html); else patchSlots(shown);
    attr(R('slots'), 'aria-busy', String(slotsStatus === 'loading'));
    const more = R('more');
    more.hidden = !(hidden || state.showAllSlots) || !win?.matchMedia?.('(max-width: 719px)').matches;
    more.textContent = state.showAllSlots ? 'Moins d’horaires' : 'Voir ' + hidden + ' autres horaires';
  }

  /** Mêmes heures : les boutons restent en place et seuls les états changés sont mis à jour. */
  function patchSlots(shown) {
    const box = R('slots'), times = shown.map(v => v.time).join('|');
    if (box.dataset.times !== times || !box.querySelector('.rmac-slot')) {
      swap('slots', shown.map(v => `<button type="button" class="rmac-slot" data-act="time" data-value="${esc(v.time)}" data-key="t-${esc(v.time)}"><strong>${esc(v.time)}</strong><span><i aria-hidden="true"></i><b></b></span></button>`).join(''));
      box.dataset.times = times;
    }
    const focused = box.contains(doc.activeElement) ? doc.activeElement : null;
    [...box.children].forEach((node, i) => {
      const v = shown[i];
      attr(node, 'data-tone', v.tone); attr(node, 'aria-pressed', String(v.selected)); attr(node, 'aria-label', v.time + ', ' + v.label);
      if (node.disabled === v.pickable) node.disabled = !v.pickable;
      text(node.querySelector('b'), v.label);
    });
    if (focused?.disabled) box.querySelector('[aria-pressed="true"], button:not(:disabled)')?.focus({ preventScroll: true });
  }

  const holdQuery = () => ({ date: state.date, time: state.time, guests: state.guests });
  // Seule une preuve du maintien existant autorise à dire que la table est gardée.
  function readHeld() { try { return Boolean(state.time && table && table !== 'loading' && adapter.isHeld?.(holdQuery()) === true); } catch { return false; } }

  /** Relecture courte d'un maintien encore dans son délai : la mention ne clignote pas. Libéré ou expiré, elle disparaît aussitôt. */
  function showHeld() {
    if (readHeld()) return true;
    try { return held && Boolean(state.time && table && table !== 'loading') && syncing() && settling() && adapter.heldLocally?.(holdQuery()) === true; } catch { return false; }
  }

  function renderTable() {
    track();
    const box = R('table');
    box.hidden = !state.time;
    if (!state.time) return;
    held = showHeld();
    const label = table === 'loading' ? 'Recherche d’une table…' : table?.label ?? 'Table à attribuer à l’enregistrement';
    const focused = box.contains(doc.activeElement);
    const changed = write(box, `<span class="rmac-badge">${ICONS.table}</span><span class="rmac-grow"><span class="rmac-step">${held ? 'Table maintenue pour vous' : 'Table proposée'}</span><strong>${esc(label)}</strong></span>${adapter.chooseTable && table?.label ? '<button type="button" class="rmac-ghost" data-act="table">Changer</button>' : ''}`);
    if (changed && focused) box.querySelector('button')?.focus();
  }

  function renderRecap() {
    track();
    const all = shownViews();
    const r = recap(state, { tableLabel: table && table !== 'loading' ? table.label?.split(' · ')[0] : '', tableHeld: held, mentionsEnabled: mentionsReady() });
    write(R('rows'), r.rows.map(x => `<div><dt>${esc(x.k)}</dt><dd>${esc(x.v)}</dd></div>`).join(''));
    text(R('main'), r.main);
    text(R('sub'), r.sub);
    const alert = alertFor(all, state.time);
    const blocked = pausing() ? '' : adapter.blocked?.() || '';
    write(R('alert'), failure || blocked
      ? `<div class="rmac-alert" role="alert">${lfxIcon('triangle-alert')}<span>${esc(failure || blocked)}</span></div>`
      : notice ? `<div class="rmac-alert" role="status">${lfxIcon(notice === firstNotice ? 'check' : 'clock')}<span>${esc(notice)}</span></div>`
      : alert ? `<div class="rmac-alert" role="status">${lfxIcon('triangle-alert')}<span>${esc(alert.text)}</span>${alert.alternative ? `<button type="button" data-act="time" data-value="${esc(alert.alternative)}">Proposer ${esc(alert.alternative)} au client</button>` : ''}</div>` : '');
    const submit = $('.rmac-submit');
    submit.disabled = busy || waiting || saved || Boolean(blocked);
    submit.setAttribute('aria-busy', String(busy || waiting));
    submit.textContent = waiting ? 'Vérification…' : busy ? 'Enregistrement…' : saved ? 'Réservation enregistrée' : 'Ajouter la réservation';
    R('infosum').textContent = infoSummary(state);
    R('infolabel').textContent = state.infoOpen ? 'Masquer' : 'Ajouter';
    $('.rmac-info-toggle').setAttribute('aria-expanded', String(state.infoOpen));
    root.classList.toggle('rmac-info-open', state.infoOpen);
    for (const [key, field] of [['room', 'room'], ['name', 'name'], ['guests', 'exact'], ['allergies', 'allergies'], ['notes', 'notes']]) {
      const input = form.elements[field];
      if (input) input.setAttribute('aria-invalid', String(Boolean(errors[key])));
    }
    for (const key of ['room', 'name', 'guests', 'time', 'allergies', 'notes']) root.querySelector('#' + id + '-err-' + key).textContent = errors[key] ?? '';
  }

  /** Synchronisation courte : le bouton ne clignote pas, et un appui attend le verdict au lieu d'être perdu. */
  const pausing = () => syncing() && settling();

  function render() { renderChoices(); renderSlots(); renderTable(); renderRecap(); }

  const swallow = promise => Promise.resolve(promise).catch(() => {});
  function dropTable() {
    tableRequest?.abort(); tableRequest = null;
    if (table && adapter.releaseTable) swallow(adapter.releaseTable());
    table = null; held = false;
  }

  /** Lecture des créneaux. `quiet` : relecture de fond, l'affichage précédent reste mais ne vaut plus verdict. */
  async function loadSlots({ quiet = false } = {}) {
    clearTimeout(roomTimer);
    request?.abort();
    const ctrl = request = new AbortController();
    const live = () => !ctrl.signal.aborted && !destroyed && request === ctrl;
    const key = contextKey(state), asked = evaluationContext(state);
    const times = adapter.slotTimes?.(state.date, state.service) ?? [];
    slotsStatus = 'loading'; evaluation = null; if (!quiet) softError = false;
    if (!quiet || !slots.length) slots = times.map(time => ({ time, state: 'pending' }));
    renderSlots(); renderTable(); renderRecap();
    try {
      const at = clock();
      const out = times.length ? await adapter.evaluateSlots({ ...asked, times }, { signal: ctrl.signal }) : [];
      if (!live()) return;
      // Réponse malformée : aucune heure n'est réputée réservable.
      if (!Array.isArray(out)) throw new Error('Réponse de disponibilité invalide.');
      slots = out.filter(s => times.includes(s?.time));
      slotsStatus = 'ready'; softError = false;
      track();
      known = new Map(slots.map(s => [s.time, TRANSIENT.has(s.state) ? known.get(s.time) : s]).filter(([, s]) => s));
      evaluation = { status: 'ready', key, at, slots };
      // Une heure devenue non réservable est retirée plutôt que gardée en silence.
      if (state.time && !views().some(v => v.selected)) {
        const lost = state.time;
        state = reduce(state, { type: 'time', value: null }); dropTable(); onStateChange(state);
        notice = lost + ' n’est plus disponible. Choisissez un autre créneau.';
      } else if (state.time && !table) loadTable();
    } catch (error) {
      if (!live()) return;
      slots = []; slotsStatus = 'error'; evaluation = null; softError = error?.code === 'NOT_SYNCED';
    }
    renderSlots(); renderTable(); renderRecap();
    wake();
  }
  const wake = () => { for (const next of loose.splice(0)) next(); };
  /** Fin de la prochaine lecture, ou `ms` écoulées. */
  const nextRead = ms => new Promise(resolve => { const timer = setTimeout(resolve, ms); loose.push(() => { clearTimeout(timer); resolve(); }); });

  async function loadTable(source = adapter.holdTable && (options => adapter.holdTable({ ...evaluationContext(state), time: state.time }, options))) {
    tableRequest?.abort();
    if (!state.time || !source) { table = null; renderTable(); renderRecap(); return; }
    const ctrl = tableRequest = new AbortController();
    const live = () => !ctrl.signal.aborted && !destroyed && tableRequest === ctrl;
    const previous = table && table !== 'loading' ? table : null;
    table = 'loading'; renderTable();
    let out = null;
    try { out = await source({ signal: ctrl.signal, previous }); } catch { /* proposition facultative : l'enregistrement revérifie */ }
    if (!live()) return; // réponse d'une saisie dépassée : ignorée
    table = out?.label ? out : null;
    renderTable(); renderRecap();
  }

  function set(action) {
    const before = state;
    state = reduce(state, action);
    if (state === before) return;
    failure = ''; notice = '';
    const field = action.type === 'field' ? action.field : action.type;
    if (errors[field] || action.type === 'kind') errors = action.type === 'kind' ? {} : { ...errors, [field]: undefined };
    onStateChange(state);
    if (before.date !== state.date || before.service !== state.service || before.guests !== state.guests) { dropTable(); render(); loadSlots(); return; }
    if (before.time !== state.time) {
      errors = { ...errors, time: undefined };
      renderSlots();
      if (state.time) loadTable(); else dropTable();
    }
    if (action.type === 'kind') renderChoices();
    if (action.type === 'toggleSlots') renderSlots();
    if (contextKey(before) !== contextKey(state)) {
      // Chambre ou type de client : ni le verdict ni les états affichés ne valent plus, relecture après la frappe.
      request?.abort(); evaluation = null; clearTimeout(roomTimer);
      slots = (adapter.slotTimes?.(state.date, state.service) ?? []).map(time => ({ time, state: 'pending' })); softError = false; slotsStatus = 'loading';
      renderSlots();
      roomTimer = setTimeout(() => { if (!destroyed) loadSlots({ quiet: true }); }, action.type === 'kind' ? 0 : roomDelay);
    }
    renderRecap();
  }

  function openInfo() {
    set({ type: 'toggleInfo' });
    if (!state.infoOpen) return;
    const body = R('info');
    win?.requestAnimationFrame?.(() => body.scrollIntoView?.({ block: 'start', behavior: reduceMotion(win) ? 'auto' : 'smooth' }));
    body.querySelector('textarea')?.focus({ preventScroll: true });
  }

  /**
   * Clic pendant une relecture (créneaux, salles ou seuil d'arrivées) : on attend un verdict au lieu de perdre
   * le clic. Rien n'est envoyé ici. '' : le créneau choisi est réservable pour la même saisie ; sinon le motif.
   */
  async function awaitVerdict(until) {
    const asked = state, wanted = state.time;
    let pending = false; // dernier état lu : seuil d'arrivées pas encore reçu
    for (;;) {
      if (destroyed) return null;
      if (state.time !== wanted) {
        const slot = slots.find(s => s.time === wanted), why = slot ? slotView(slot).label : '';
        notice = '';
        return `Réservation non enregistrée : ${wanted} n’est plus disponible${why ? ' (' + why.toLowerCase() + ')' : ''}. Choisissez un autre créneau.`;
      }
      if (state !== asked) return 'Réservation non enregistrée : la saisie a changé pendant la vérification. Vérifiez-la, puis confirmez.';
      const verdict = slotsStatus === 'loading' ? null : verdictFor(evaluation, state, clock()), blocked = adapter.blocked?.() || '';
      if (evaluation?.slots) pending = evaluation.slots.find(s => s.time === wanted)?.state === 'stale';
      if (verdict?.ok && !blocked) return '';
      if (verdict?.reason === 'refused') return 'Réservation non enregistrée : ce créneau n’est plus réservable. Choisissez-en un autre.';
      const left = until - performance.now();
      if (left <= 0 || win?.navigator?.onLine === false) {
        return blocked || (pending ? 'Réservation non enregistrée : le seuil conseillé des arrivées est en cours de synchronisation. Réessayez dans un instant.' : 'Réservation non enregistrée : la disponibilité n’a pas pu être vérifiée. Réessayez dans un instant.');
      }
      if (slotsStatus !== 'loading' && !blocked) { await nextRead(Math.min(left, 400)); if (!destroyed && slotsStatus !== 'loading' && state === asked && !verdictFor(evaluation, state, clock()).ok) loadSlots({ quiet: true }); }
      else await nextRead(Math.min(left, 400));
    }
  }

  const FIELDS = { room: 'room', name: 'name', guests: 'exact', allergies: 'allergies', notes: 'notes' };
  async function submit() {
    const paused = pausing();
    if (busy || waiting || saved || destroyed || (!paused && adapter.blocked?.())) return;
    failure = ''; notice = '';
    let verdict = paused ? { ok: false, reason: 'missing' } : verdictFor(evaluation, state, clock());
    let out = buildRequest(state, { verdict, mentionsEnabled: mentionsReady() || hasMentions(state.mentions) });
    if (!out.ok) {
      errors = out.errors;
      const first = ['room', 'name', 'guests', 'time', 'allergies', 'notes'].find(k => errors[k]);
      if (['allergies', 'notes'].includes(first) && !state.infoOpen) openInfo();
      // Seul le verdict manque : le clic attend la fin de la vérification, puis part une fois.
      if (state.time && errors.time && verdict.reason !== 'refused') {
        if (Object.keys(errors).length === 1) { errors = {}; await settle(); return; }
        if (slotsStatus !== 'loading') loadSlots({ quiet: true });
      }
      renderRecap();
      (first === 'time' ? R('slots').querySelector('[aria-pressed="true"], button:not(:disabled)') : form.elements[FIELDS[first]])?.focus();
      return;
    }
    await send(out.request, performance.now() + VERDICT_WAIT);
  }

  async function settle(until = performance.now() + VERDICT_WAIT) {
    waiting = true; form.inert = true; notice = 'Vérification des disponibilités avant l’enregistrement…'; renderRecap();
    const refusal = await awaitVerdict(until);
    waiting = false;
    if (destroyed || refusal === null) return; // écran quitté ou compte changé : rien ne part
    notice = ''; form.inert = false;
    const out = refusal ? null : buildRequest(state, { verdict: verdictFor(evaluation, state, clock()), mentionsEnabled: mentionsReady() || hasMentions(state.mentions) });
    if (out?.ok) { await send(out.request, until); return; }
    failure = refusal || 'Réservation non enregistrée : la disponibilité n’a pas pu être vérifiée. Réessayez dans un instant.';
    renderSlots(); renderRecap();
    (state.time ? $('.rmac-submit') : R('slots').querySelector('button:not(:disabled)'))?.focus();
  }

  async function send(payload, until) {
    busy = true; form.inert = true; renderRecap();
    let result = null;
    try { result = await adapter.submit(payload); }
    catch (error) { result = { ok: false, message: error?.code === 'OFFLINE' ? 'Hors connexion : la réservation n’a pas été envoyée.' : 'Enregistrement non confirmé. Vérifiez la liste des réservations avant de réessayer.' }; }
    if (destroyed) return;
    busy = false; form.inert = false;
    if (result?.ok === true) { saved = true; form.inert = true; table = null; held = false; renderRecap(); onDone(result, payload); return; }
    // Seuil redevenu inconnu juste avant la création : rien n'a été envoyé, on reprend l'attente dans le même délai.
    if (result?.pending === true && performance.now() < until) { loadSlots({ quiet: true }); await settle(until); return; }
    if (result?.suggestedTime) {
      set({ type: 'time', value: result.suggestedTime });
      notice = 'Nouvel horaire : ' + result.suggestedTime + '. Vérifiez la table, puis confirmez.';
    } else failure = result?.message || 'La réservation n’a pas été enregistrée. Vérifiez le créneau puis réessayez.';
    loadSlots({ quiet: true });
    $('.rmac-submit').focus();
  }

  const onClick = event => {
    const t = event.target.closest('[data-act]');
    if (!t || !root.contains(t) || t.disabled) return;
    if ((busy || waiting) && t.dataset.act !== 'back') return; // la saisie vérifiée est celle qui sera envoyée
    const v = t.dataset.value;
    switch (t.dataset.act) {
      case 'kind': set({ type: 'kind', value: v }); break;
      case 'date': set({ type: 'date', value: v }); break;
      case 'guests': set({ type: 'guests', value: Number(v) }); if (Number(v) > QUICK_GUESTS) form.elements.exact.focus(); break;
      case 'service': set({ type: 'service', value: v }); break;
      case 'time': set({ type: 'time', value: v }); break;
      case 'more': set({ type: 'toggleSlots' }); break;
      case 'retry': loadSlots(); break;
      case 'info': openInfo(); break;
      case 'table': loadTable(async ({ previous, signal }) => (await adapter.chooseTable({ signal })) ?? previous); break;
      case 'submit': submit(); break;
      case 'cancel': onCancel?.(); break;
      case 'back': onBack?.(); break;
    }
  };
  const onPicker = event => { const input = event.target.closest('.rmac-cal input'); if (input) { try { input.showPicker?.(); } catch { /* navigateur sans showPicker : saisie clavier */ } } };
  const onInput = event => {
    const t = event.target;
    if (['name', 'room', 'allergies', 'notes'].includes(t.name)) set({ type: 'field', field: t.name, value: t.value });
    else if (t.name === 'exact' && t.value) set({ type: 'guests', value: Number(t.value) });
  };
  const onChange = event => { if (event.target.name === 'day') set({ type: 'date', value: event.target.value }); };
  const onSubmit = event => { event.preventDefault(); submit(); };
  const onResize = () => renderSlots();
  root.addEventListener('click', onClick);
  root.addEventListener('click', onPicker);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  form.addEventListener('submit', onSubmit);
  const media = win?.matchMedia?.('(max-width: 719px)');
  media?.addEventListener?.('change', onResize);

  if (!state.service || !(adapter.services?.(state.date) ?? []).some(s => s.key === state.service && s.enabled)) {
    state = { ...state, service: (adapter.services?.(state.date) ?? []).find(s => s.enabled)?.key ?? state.service };
  }
  // Le maintien expire côté serveur : l'affichage suit sa preuve, jamais un compte à rebours local.
  // Le verdict est relu avant de vieillir, pour qu'une saisie longue ne demande pas deux validations.
  const heldTimer = setInterval(() => {
    if (evaluation && !busy && !saved && doc.visibilityState !== 'hidden' && clock() - evaluation.at > VERDICT_MAX_AGE * .75) loadSlots({ quiet: true });
    if (table && table !== 'loading' && showHeld() !== held) { renderTable(); renderRecap(); }
  }, 1000);
  render();
  loadSlots();

  return {
    get state() { return state; },
    /** Données partagées changées (instantané, salles, seuil, connexion) : relecture sans effacer la saisie. */
    refreshMentions() { if (refreshMentions()) renderRecap(); },
    refresh() { if (!destroyed && !busy && !saved) { refreshMentions(); loadSlots({ quiet: true }); } },
    /** Un départ d'écran doit être confirmé si quelque chose a été saisi. */
    get dirty() { return Boolean(state.name.trim() || state.room.trim() || state.allergies.trim() || state.notes.trim() || state.time || hasMentions(state.mentions)); },
    get busy() { return busy; },
    destroy() {
      if (destroyed) return;
      clearInterval(heldTimer); clearTimeout(roomTimer); clearTimeout(unsureTimer);
      request?.abort(); if (!busy) dropTable(); destroyed = true; stopKeeping(); wake(); unbindMentions();
      root.removeEventListener('click', onClick); root.removeEventListener('click', onPicker); root.removeEventListener('input', onInput); root.removeEventListener('change', onChange);
      form.removeEventListener('submit', onSubmit); media?.removeEventListener?.('change', onResize);
      root.innerHTML = ''; root.classList.remove('rmac', 'rmac-info-open');
    },
  };
}
