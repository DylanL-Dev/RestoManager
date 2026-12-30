/* LF-ONBOARDING-01 — didacticiel LiveFloor par métier. Module autonome : aucun réseau, aucun accès au service.
 * mountLearning(root, {role, scope, storage, guides, onGuide, onClose}) ; voir docs/audits/LF-ONBOARDING-01_DIDACTICIEL_20261228.md */
import {lfxIcon as icon, esc} from '../live-floor/lf-icons.mjs';
import {ROLES, LESSONS, READY, DEMO, lessonsFor, upcomingFor, minutes} from './lf-learning-content.mjs';
import {createProgress, share, pickTip, milestone, confetti} from './lf-learning-state.mjs';
import {createSim, act} from './lf-learning-sim.mjs';
import {scene, logo} from './lf-learning-scenes.mjs';

const b = (label, go, value = '', cls = '', extra = '') => `<button type="button" class="lfl-b ${cls}" data-go="${go}" data-v="${esc(value)}"${extra}>${label}</button>`;

/* Espaces insécables avant la ponctuation double et dans les guillemets, hors balises. */
const nbsp = html => html.replace(/>[^<]+/g, t => t.replace(/ ([:;?!»])/g, '\u00a0$1').replace(/« /g, '«\u00a0'));

export function mountLearning(root, {role = null, scope = null, storage = null, faq = [], lexicon = [], onGuide = null, onClose = null, director = true} = {}) {
  const fixed = ROLES.some(r => r.id === role), progress = createProgress({scope, storage}), abort = new AbortController();
  const ui = {page: fixed ? 'home' : 'roles', role: fixed ? role : null, mode: 'quick', lesson: null, step: 0, sim: null, hint: '', tip: null, lastTip: null, won: null, demo: 0};
  root.classList.add('lfl');
  const info = () => ROLES.find(r => r.id === ui.role), step = () => ui.lesson?.steps[ui.step];
  const say = text => { root.querySelector('.lfl-live').textContent = text; };

  function rolesPage() {
    return `<div class="lfl-intro"><h1>Quel est votre métier ?</h1><p>Chaque parcours montre vos gestes, sur un restaurant fictif.</p></div><div class="lfl-roles">${ROLES.map(r => { const q = share(progress, r.id, 'quick'); return b(`${icon(r.icon)}<b>${r.title}</b><span>${r.text}</span><small>${q.n ? `${q.n} sur ${q.total} réussis` : `Prise en main : ${minutes(lessonsFor(r.id, 'quick'))} min`}</small>`, 'role', r.id, 'lfl-role'); }).join('')}</div>${director ? `<div class="lfl-dir"><div><h2>Visite guidée de LiveFloor</h2><p>Un dîner fictif en cinq étapes, vu par la Réception et le restaurant.</p></div>${b('Commencer la visite', 'demo', '', 'p')}</div>` : ''}`;
  }
  function row(l) {
    const ok = progress.done(l);
    return `<li>${b(`<span class="lfl-mark${ok ? ' ok' : ''}" aria-hidden="true">${ok ? icon('check') : ''}</span><span><b>${l.title}</b><small>${l.goal}</small></span><em>${ok ? 'Refaire' : 'Commencer'}</em>`, 'lesson', l.id, 'lfl-lesson', ` aria-label="${ok ? 'Refaire' : 'Commencer'} : ${esc(l.title)}${ok ? ', déjà réussi' : ''}"`)}</li>`;
  }
  function home() {
    const r = info(), list = lessonsFor(r.id, ui.mode), s = share(progress, r.id, ui.mode), next = list.find(l => !progress.done(l)), up = upcomingFor(r.id), chapters = [...new Set(list.map(l => l.chapter))], words = lexicon.length > 0;
    return `<div class="lfl-intro"><h1>${r.title}</h1><p>${next ? r.text : 'Tout est réussi. Vous pouvez refaire un exercice quand vous voulez.'}</p></div>
      <div class="lfl-seg" role="group" aria-label="Parcours">${[['quick', 'Prise en main'], ['full', 'Parcours complet']].map(([k, l]) => b(`${l}<small>${minutes(lessonsFor(r.id, k))} min</small>`, 'mode', k, '', ` aria-pressed="${ui.mode === k}"`)).join('')}</div>
      ${next ? `<section class="lfl-next"><div><span>${s.n ? 'Exercice suivant' : 'Premier exercice'}</span><h2>${next.title}</h2><p>${next.goal}</p></div>${b('Commencer', 'lesson', next.id, 'p')}</section>` : ''}
      <section><div class="lfl-h"><h2>Je sais faire</h2><span>${s.n} sur ${s.total}</span></div><div class="lfl-bar" role="progressbar" aria-label="Exercices réussis" aria-valuemin="0" aria-valuemax="${s.total}" aria-valuenow="${s.n}"><i style="width:${s.n / s.total * 100}%"></i></div>${chapters.map(c => `${ui.mode === 'full' ? `<h3>${c}</h3>` : ''}<ul class="lfl-ul">${list.filter(l => l.chapter === c).map(row).join('')}</ul>`).join('')}</section>
      <section><div class="lfl-h"><h2>Avant le vrai service</h2></div><div class="lfl-ready">${READY[r.id].map(([id, text]) => `<label><input type="checkbox" data-ready="${r.id}:${id}"${progress.data.ready[r.id + ':' + id] ? ' checked' : ''}><span>${text}</span></label>`).join('')}</div></section>
      ${up.length ? `<section class="lfl-up"><div class="lfl-h"><h2>Pas encore disponible</h2></div><ul>${up.map(u => `<li><b>${u.title}</b><span>${u.text}</span></li>`).join('')}</ul></section>` : ''}
      ${faq.length ? `<details class="lfl-d"><summary>Une question ?</summary>${faq.filter(f => f.roles.includes(r.rm016)).map(f => `<details><summary>${esc(f.title)}</summary><p>${esc(f.text)}</p></details>`).join('') || '<p>Demandez à votre responsable.</p>'}</details>` : ''}
      ${words ? `<details class="lfl-d"><summary>Les mots du restaurant</summary><dl>${lexicon.map(([w, m]) => `<dt>${esc(w)}</dt><dd>${esc(m)}</dd>`).join('')}</dl></details>` : ''}
      <details class="lfl-d"><summary>Réglages de l’aide</summary><label><input type="checkbox" data-set="tipsOff"${progress.data.tipsOff ? '' : ' checked'}><span>Afficher des astuces</span></label><label><input type="checkbox" data-set="partyOff"${progress.data.partyOff ? '' : ' checked'}><span>Fêter les étapes réussies</span></label><p>${progress.kept ? 'Votre progression est gardée sur cet appareil.' : 'Votre progression n’est pas gardée après la fermeture.'}</p>${b('Tout recommencer', 'reset')}</details>`;
  }
  function lessonPage() {
    const l = ui.lesson, st = step(), last = ui.step === l.steps.length - 1;
    return `<div class="lfl-work"><section class="lfl-coach" aria-labelledby="lfl-say"><div class="lfl-h"><span>${esc(l.title)}</span><span>${ui.step + 1} sur ${l.steps.length}</span></div><div class="lfl-bar" aria-hidden="true"><i style="width:${(ui.step + 1) / l.steps.length * 100}%"></i></div>
      <h1 id="lfl-say" tabindex="-1">${st.say}</h1>${st.more ? `<p>${st.more}</p>` : ''}${ui.hint ? `<p class="lfl-hint" role="status">${esc(ui.hint)}</p>` : ''}
      <div class="lfl-row">${st.on ? b('Un indice', 'hint') : b(last ? 'Terminer' : 'Continuer', 'next', '', 'p')}${ui.step ? b('Recommencer', 'lesson', l.id, 'lfl-q') : ''}</div></section>
      <section class="lfl-screen" aria-label="Écran d’exercice, données fictives"><p class="lfl-fake">Exercice, données fictives</p><div class="lfl-sim">${scene(ui.sim)}</div></section></div>`;
  }
  function donePage() {
    const l = ui.lesson, list = lessonsFor(ui.role, ui.mode), next = list.find(x => !progress.done(x)), g = onGuide && l.guide;
    return `<div class="lfl-done"><span class="lfl-mark ok big" aria-hidden="true">${icon('check')}</span><h1 tabindex="-1">${ui.won ? ui.won.label : 'Exercice réussi'}</h1><p>${esc(l.title)}. Rien n’a été modifié dans le vrai service.</p>
      <div class="lfl-row">${next ? b('Suivant : ' + next.title, 'lesson', next.id, 'p') : b('Retour à mon parcours', 'home', '', 'p')}${next ? b('Mon parcours', 'home') : ''}${g ? b('Voir sur mon vrai écran', 'guide', l.guide) : ''}</div>
      ${ui.tip ? `<aside class="lfl-tip" aria-label="Astuce"><div><b>Astuce</b><p>${ui.tip.text}</p></div><div class="lfl-row">${b('Compris', 'tip-ok', '', 'lfl-q')}${b('Ne plus afficher d’astuces', 'tip-off', '', 'lfl-q')}</div></aside>` : ''}</div>`;
  }
  const demoStart = () => createSim({actor: 'manager', arrivals: [{id: 'r2', name: 'Exemple Durand', room: '', pax: 4, time: '19:45', rank: 'B', table: '7', status: 'waiting'}]});
  function demoAt(n) { let s = demoStart(); for (const d of DEMO.slice(0, n)) { if (d.actor) s.actor = d.actor; for (const [a, v] of d.actions) s = act(s, a, v).state; } return s; }
  function demoPage() {
    const n = ui.demo, s = demoAt(n), d = DEMO[n - 1], end = n === DEMO.length;
    return `<div class="lfl-demo"><section class="lfl-coach"><div class="lfl-h"><span>Visite guidée</span><span>${n} sur ${DEMO.length}</span></div><div class="lfl-bar" aria-hidden="true"><i style="width:${n / DEMO.length * 100}%"></i></div><h1 tabindex="-1">${d ? d.say : 'Un client de l’hôtel dîne ce soir. Suivez-le sur les deux écrans.'}</h1>
      <div class="lfl-row">${n ? b('Précédent', 'demo-go', n - 1) : ''}${end ? b('Terminer', 'home', '', 'p') : b(n ? 'Suivant' : 'Commencer', 'demo-go', n + 1, 'p')}</div></section>
      <div class="lfl-pair" inert><section class="${d?.side === 'service' ? '' : 'hot'}" aria-label="Écran de la Réception, fictif"><p class="lfl-fake">Réception, données fictives</p><div class="lfl-sim">${scene(n ? s : {...s, booking: {...s.booking, room: '204'}}, n ? 'follow' : 'slots')}</div></section><section class="${d?.side === 'reception' || !d ? '' : 'hot'}" aria-label="Écran du restaurant, fictif"><p class="lfl-fake">Restaurant, données fictives</p><div class="lfl-sim">${scene(s, s.screen === 'accompany' ? 'accompany' : 'service')}</div></section></div></div>`;
  }
  const PAGES = {roles: rolesPage, home, lesson: lessonPage, done: donePage, demo: demoPage};
  function render(focus = false) {
    const y = root.querySelector('.lfl-main')?.scrollTop ?? 0, live = document.activeElement, keep = root.contains(live) ? [live.dataset.sim, live.dataset.go, live.dataset.v, live.dataset.in] : null, back = ui.page === 'roles' ? null : ui.page === 'home' ? (fixed ? null : 'roles') : 'home';
    root.innerHTML = nbsp(`<header class="lfl-head">${back ? b(back === 'roles' ? 'Métiers' : 'Quitter', back === 'roles' ? 'roles' : 'home', '', 'lfl-q') : '<span></span>'}<strong>${logo}<span>Apprendre</span></strong>${onClose ? b(icon('x'), 'close', '', 'sq', ' aria-label="Fermer l’aide"') : '<span></span>'}</header><p class="lfl-live lfl-sr" role="status"></p><main class="lfl-main" data-page="${ui.page}">${PAGES[ui.page]()}</main>`);
    const main = root.querySelector('.lfl-main');
    if (focus) { main.scrollTop = 0; root.scrollIntoView?.({block: 'start'}); main.querySelector('h1')?.focus?.({preventScroll: true}); }
    else { main.scrollTop = y; if (keep) ([...root.querySelectorAll('[data-sim],[data-go],[data-in]')].find(n => n.dataset.sim === keep[0] && n.dataset.go === keep[1] && n.dataset.v === keep[2] && n.dataset.in === keep[3]) || main.querySelector('h1')).focus({preventScroll: true}); } // le geste a fait disparaître le bouton : la consigne reprend le focus
  }
  function advance() {
    ui.hint = '';
    if (ui.step < ui.lesson.steps.length - 1) { ui.step++; if (step().screen) ui.sim.screen = step().screen; render(); say(step().say); return; }
    const l = ui.lesson; progress.complete(l); ui.won = milestone({role: ui.role, lesson: l, progress});
    const now = Date.now(), when = {pin: 'pin', 'escort-server': 'accompany', 'escort-host': 'accompany', change: 'install', release: 'release', offline: 'offline', 'rooms-station': 'station-rooms', rooms: 'rooms', alternatives: 'slot', book: 'rooms', team: 'team', device: 'install', closeout: 'release'}[l.id];
    ui.tip = pickTip({role: ui.role, when, progress, now, last: ui.lastTip, pointer: matchMedia('(pointer: fine)').matches ? 'fine' : 'coarse'});
    if (ui.tip) { progress.seen(ui.tip); ui.lastTip = now; }
    if (ui.won) { progress.party(ui.won.id); confetti(); }
    ui.page = 'done'; render(true); say(ui.won?.label || 'Exercice réussi');
  }
  function simulate(action, value) {
    const st = step(); if (!st) return;
    if (!st.on) { ui.hint = 'Lisez l’explication, puis touchez « ' + (ui.step === ui.lesson.steps.length - 1 ? 'Terminer' : 'Continuer') + ' ».'; render(); return; }
    const base = st.on.replace(/^refused:/, ''), wanted = base === action || base.startsWith(action + '-') || st.allow.includes(action) || (action === 'key' && st.on === 'pin-ok');
    if (!wanted) { ui.hint = st.hint; render(); return; }
    const r = act(ui.sim, action, value); ui.sim = r.state; const event = r.event ?? 'refused:' + action;
    if (event === st.on) { const note = r.state.note; advance(); if (note && ui.page === 'lesson') { ui.hint = note; render(); } return; }
    ui.hint = r.state.note; render(); if (ui.hint) say(ui.hint);
  }
  const GO = {
    roles() { ui.page = 'roles'; ui.role = null; }, role(v) { ui.role = v; ui.page = 'home'; ui.mode = 'quick'; }, home() { ui.page = ui.role ? 'home' : 'roles'; ui.lesson = null; }, mode(v) { ui.mode = v; },
    lesson(v) { const l = LESSONS.find(x => x.id === v && x.roles.includes(ui.role)); if (!l) return; const host = ui.role === 'host' && l.start.actor === 'lea' ? {actor: 'ines'} : {}; Object.assign(ui, {page: 'lesson', lesson: l, step: 0, hint: '', tip: null, won: null, sim: createSim({...l.start, ...host})}); },
    hint() { ui.hint = step().hint; }, demo() { ui.page = 'demo'; ui.demo = 0; }, 'demo-go'(v) { ui.demo = Math.max(0, Math.min(DEMO.length, Number(v))); },
    'tip-ok'() { ui.tip = null; }, 'tip-off'() { progress.set('tipsOff', true); ui.tip = null; }, reset() { progress.reset(); }
  };
  const on = (type, fn) => root.addEventListener(type, fn, {signal: abort.signal});
  on('click', e => {
    const n = e.target.closest('[data-sim],[data-go]'); if (!n || !root.contains(n)) return;
    if (n.dataset.sim !== undefined) { if (ui.page === 'lesson') simulate(n.dataset.sim, n.dataset.v); return; }
    const go = n.dataset.go, v = n.dataset.v;
    if (go === 'next') return advance(); if (go === 'close') return onClose?.(); if (go === 'guide') return onGuide?.(v);
    GO[go]?.(v); render(['roles', 'role', 'home', 'lesson', 'demo'].includes(go));
  });
  on('input', e => { const k = e.target.dataset.in; if (k && ui.page === 'lesson') { const r = act(ui.sim, k, e.target.value); ui.sim = r.state; const v = {'room-number': r.state.booking.room, 'draft-pin': r.state.draft.pin}[k]; if (v !== undefined && v !== e.target.value) e.target.value = v; } });
  on('change', e => { if (e.target.dataset.ready) progress.tick(e.target.dataset.ready); if (e.target.dataset.set) progress.set(e.target.dataset.set, !e.target.checked); });
  on('keydown', e => {
    if (e.key === 'Escape' && ui.page !== 'roles' && !(fixed && ui.page === 'home')) { e.preventDefault(); GO[ui.page === 'home' ? 'roles' : 'home'](); render(true); return; }
    if (ui.page === 'lesson' && ui.sim.screen === 'pin' && /^(\d|Backspace)$/.test(e.key)) { e.preventDefault(); simulate(e.key === 'Backspace' ? 'erase' : 'key', e.key); return; }
    const o = e.target.closest?.('[role=radio]'); if (o && /^Arrow/.test(e.key)) { e.preventDefault(); const g = [...o.parentElement.children]; g[(g.indexOf(o) + (/Down|Right/.test(e.key) ? 1 : g.length - 1)) % g.length].click(); }
  });
  render();
  return {open: (r, id) => { if (ROLES.some(x => x.id === r) && (!fixed || r === role)) { GO.role(r); if (id) GO.lesson(id); render(true); } }, destroy() { abort.abort(); root.replaceChildren(); root.classList.remove('lfl'); }};
}
