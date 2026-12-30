// LF-ONBOARDING-01 — parcours par métier, exercices et visite guidée, dans la fenêtre d'aide existante (RM-016).
// Affichage seul : aucune requête, aucun accès au service. La mémoire passe par les préférences RM-016 déjà cloisonnées.
import { DEMO, SCENARIOS, createPractice, demoFrame } from './practice-engine.mjs?v=20261228-lf411';
import { JOBS, LESSONS, STATUS_LABEL, canPresentDemo, checklist, jobsFor, lessonStatus, readPlus } from './learning-content.mjs?v=20261228-lf411';
import { installTips, tipsFor } from './tips.mjs?v=20261228-lf411';
import { MILESTONES, cheerFor, playConfetti } from './milestones.mjs?v=20261228-lf411';

// Tracés officiels Lucide (ISC) absents du registre local lucide-local.js.
const EXTRA_ICONS = {
  lightbulb: ['M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5', 'M9 18h6', 'M10 22h4'],
  presentation: ['M2 3h20', 'M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3', 'm7 21 5-5 5 5'],
};
const SVG = 'http://www.w3.org/2000/svg';

export function createLearningHub(ctx) {
  const { role, center, content, setTitle, status, home, getPlus, save, valid, caps, hasGuide, startGuide } = ctx;
  const { el, button: baseButton } = ctx.ui;
  const icon = name => {
    if (!EXTRA_ICONS[name]) return ctx.ui.icon(name);
    const svg = document.createElementNS(SVG, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 24, height: 24, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    for (const d of EXTRA_ICONS[name]) { const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', d); svg.append(p); }
    return svg;
  };
  const button = (label, fn, cls, glyph) => { const b = baseButton(label, fn, cls); if (glyph) b.prepend(icon(glyph)); return b; };
  const ui = { el, button, icon, icons: ctx.ui.icons };
  let view = 'home', demo = null;

  const status_ = id => lessonStatus(id, caps());
  const badge = state => { const b = el('span', 'rmHubBadge', STATUS_LABEL[state]); b.dataset.state = state; return b; };
  const heading = (text, focus) => { const h = el('h2', 'rmHubTitle', text); if (focus) h.tabIndex = -1; return h; };

  /** Ouvre une vue dans la fenêtre d'aide. Le focus va au titre : la suite se lit dans l'ordre. */
  function enter(name, title, back) {
    view = name; demo = null; content.replaceChildren(); setTitle(title, name === 'demo' || name === 'practice' ? 'DONNÉES FICTIVES' : undefined); status('');
    center.classList.toggle('rmLearningWide', name === 'demo' || name === 'practice');
    const bar = el('div', 'rmHubBar'); bar.append(button(back.label, back.go, 'rmLearnSecondary', 'arrow-left')); content.append(bar); center.scrollTop = 0;
    return bar;
  }
  const toHome = { label: 'Retour à l’aide', go: () => home() };
  const toJob = id => ({ label: `Parcours ${JOBS[id].title}`, go: () => openJob(id) });

  /**
   * Salue la première réussite de la liste ([type, identifiant], la plus importante d'abord) et retient les autres.
   * Le bandeau est décoratif : le texte est aussi annoncé et reste lisible dans la page. Il ne capte ni clic ni focus.
   */
  function celebrate(list, detail = '') {
    const plus = getPlus(), fresh = list.filter(([kind, id]) => plus.cheers[kind + '-' + id] !== true), [kind, id] = fresh[0] ?? list[0] ?? [];
    const mode = valid() && center.open && cheerFor(kind, id, plus, { now: Date.now(), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
    if (!mode) return '';
    for (const [k, i] of fresh) if (MILESTONES[k].party) plus.cheers[k + '-' + i] = true;
    if (mode === 'party' && playConfetti(center)) plus.cheerAt = Date.now();
    save(); clearTimeout(cheerTimer); center.querySelector('.rmCheer')?.remove();
    const title = MILESTONES[kind].title, box = el('div', 'rmCheer'), words = el('div'); box.setAttribute('aria-hidden', 'true'); if (plus.cheersOff) box.dataset.still = 'true';
    words.append(el('strong', '', title)); if (detail) words.append(el('span', '', detail)); box.append(icon(kind === 'chapter' ? 'check-circle-2' : 'sparkles'), words); center.append(box); ui.icons();
    cheerTimer = setTimeout(() => box.remove(), kind === 'chapter' ? 1800 : 3600);
    return title;
  }
  let cheerTimer = 0;
  const milestonesOf = jobId => { const c = jobId && checklist(jobId, getPlus()), plus = getPlus(); return !c ? [] : [...(c.complete ? [['mastered', jobId]] : []), ...(c.quickDone ? [['discovery', jobId]] : [])].filter(([k, i]) => plus.cheers[k + '-' + i] !== true); };

  // ——— Accueil de l'aide ———
  function homeSection() {
    view = 'home'; demo = null; center.classList.remove('rmLearningWide');
    const plus = getPlus(), section = el('section', 'rmHub'); section.setAttribute('aria-labelledby', 'rmHubHeading');
    const h = heading(role === 'reception' ? 'Votre parcours' : 'Apprendre par métier'); h.id = 'rmHubHeading'; section.append(h);
    if (canPresentDemo(role)) {
      const box = el('div', 'rmHubDemo'), words = el('div'), chapter = Math.min(plus.demo, DEMO.length - 1);
      words.append(el('h3', '', 'Visite guidée de LiveFloor'), el('p', '', `Un service complet en ${DEMO.length} chapitres, environ 8 minutes. Clients et tables fictifs.`));
      const actions = el('div', 'rmHubActions'); actions.append(button(chapter ? `Reprendre au chapitre ${chapter + 1}` : 'Commencer la visite', () => openDemo(chapter), 'rmLearnPrimary', 'presentation'));
      if (chapter) actions.append(button('Depuis le début', () => openDemo(0), 'rmLearnSecondary'));
      box.append(words, actions); section.append(box);
    }
    const grid = el('div', 'rmHubJobs');
    for (const id of jobsFor(role)) {
      const job = JOBS[id], c = checklist(id, plus), card = button('', () => openJob(id), 'rmHubJob'); card.dataset.job = id;
      const words = el('span', 'rmHubJobWords'); words.append(el('strong', '', job.title), el('span', '', job.text), el('small', '', c.complete ? 'Parcours maîtrisé' : c.done ? `${c.done} sur ${c.total} étapes` : `Prise en main : ${job.minutes} min`));
      card.append(icon(c.complete ? 'check-circle-2' : job.icon), words); grid.append(card);
    }
    section.append(grid, preferences()); return section;
  }
  function preferences() {
    const plus = getPlus(), box = el('details', 'rmLearnAll rmHubPrefs'); box.append(el('summary', '', 'Astuces et animations'));
    const toggle = (label, hint, key) => { const l = el('label', 'rmHubSwitch'), i = el('input'), w = el('span'); i.type = 'checkbox'; i.checked = !plus[key]; i.addEventListener('change', () => { getPlus()[key] = !i.checked; save(); if (key === 'tipsOff' && !i.checked) tips.remove(); }); w.append(el('strong', '', label), el('small', '', hint)); l.append(i, w); return l; };
    box.append(toggle('Proposer des astuces', 'Une lampe discrète, au plus une par visite, jamais pendant une saisie.', 'tipsOff'), toggle('Animer les réussites', 'Des confettis quand vous réussissez une étape. Jamais si votre appareil réduit les animations.', 'cheersOff'));
    const list = el('ul', 'rmHubTips'); for (const t of tipsFor(role, caps())) { const li = el('li'); li.append(el('strong', '', t.title), el('p', '', t.text)); list.append(li); }
    const again = button('Revoir les astuces pendant le service', () => { const p = getPlus(); p.tips = {}; p.tipAt = 0; p.tipsOff = false; save(); box.querySelector('input').checked = true; status('Les astuces seront proposées de nouveau, une à la fois.'); }, 'rmLearnSecondary');
    box.append(el('h3', '', 'Toutes les astuces'), list, again); return box;
  }

  // ——— Parcours d'un métier ———
  function openJob(id, message = '') {
    if (!valid() || !jobsFor(role).includes(id)) return false;
    const job = JOBS[id], plus = getPlus(), c = checklist(id, plus);
    enter('job', `Parcours ${job.title}`, toHome);
    const lead = heading(job.text, true), meter = el('progress', 'rmHubMeter'); meter.max = c.total; meter.value = c.done; meter.setAttribute('aria-label', 'Progression du parcours');
    const row = el('div', 'rmHubProgress'); row.append(meter, el('span', '', `${c.done} sur ${c.total} étapes`));
    content.append(lead, row);
    if (c.next) content.append(button(c.done ? 'Continuer' : 'Commencer', () => openItem(id, c.next), 'rmLearnPrimary', 'arrow-up-right'));
    for (const [title, items] of [['Prise en main', c.quick], ['S’exercer sans risque', c.practices], ['Aller plus loin', c.deep]]) {
      const list = el('ul', 'rmHubList');
      for (const item of items) {
        const li = el('li'), practice = item.kind === 'done', source = practice ? SCENARIOS[item.id] : LESSONS[item.id];
        const b = button('', () => openItem(id, item), 'rmHubItem'); b.dataset.item = item.id; b.append(icon(item.done ? 'check-circle-2' : source.icon), el('span', '', source.title));
        const state = practice ? null : status_(item.id);
        if (item.done) b.append(el('span', 'rmHubDone', practice ? 'Réussi' : 'Vu')); else if (state && state !== 'ready') b.append(badge(state));
        li.append(b); list.append(li);
      }
      content.append(el('h3', 'rmHubGroup', title), list);
    }
    if (job.soon.length) {
      const list = el('ul', 'rmHubSoon'); for (const s of job.soon) { const li = el('li'), head = el('div'); head.append(el('strong', '', LESSONS[s].title), badge('soon')); li.append(head, el('p', '', LESSONS[s].text)); list.append(li); }
      content.append(el('h3', 'rmHubGroup', 'Bientôt'), list);
    }
    if (c.done) content.append(button('Remettre ce parcours à zéro', () => { const p = getPlus(); for (const x of [...job.quick, ...job.deep]) delete p.seen[x]; for (const x of job.practices) delete p.done[x]; save(); openJob(id); status('Parcours remis à zéro.'); }, 'rmLearnTextButton'));
    ui.icons(); lead.focus({ preventScroll: true }); if (message) status(message);
    return true;
  }
  const openItem = (jobId, item) => item.kind === 'done' ? openPractice(item.id, jobId) : openLesson(item.id, jobId);

  function openLesson(id, jobId) {
    const l = LESSONS[id]; if (!valid() || !l || l.soon) return false;
    enter('lesson', JOBS[jobId]?.title ?? 'Explication', jobId ? toJob(jobId) : toHome);
    const state = status_(id), h = heading(l.title, true); content.append(h);
    if (state !== 'ready') { content.append(badge(state), el('p', 'rmLearnStatus', 'Cette fonction n’est pas visible sur ce compte ou cet appareil pour le moment.')); }
    content.append(el('p', 'rmHubText', l.text));
    const points = el('ul', 'rmHubPoints'); for (const p of l.points) points.append(el('li', '', p)); content.append(points);
    const actions = el('div', 'rmHubActions');
    actions.append(button('J’ai compris', () => {
      getPlus().seen[id] = true; save();
      if (!jobId) return home();
      const message = celebrate(milestonesOf(jobId), JOBS[jobId].title), next = checklist(jobId, getPlus()).next;
      if (message || !next) openJob(jobId, message); else openItem(jobId, next);
    }, 'rmLearnPrimary'));
    if (l.practice && practiceAllowed(l.practice)) actions.append(button('Essayer le geste', () => openPractice(l.practice, jobId), 'rmLearnSecondary'));
    if (l.guide && state === 'ready' && hasGuide(l.guide)) actions.append(button('Voir dans mon écran', () => startGuide(l.guide), 'rmLearnSecondary'));
    content.append(actions); ui.icons(); h.focus({ preventScroll: true }); return true;
  }

  // ——— Exercices ———
  const practiceAllowed = id => Object.hasOwn(SCENARIOS, id) && SCENARIOS[id].jobs.some(j => jobsFor(role).includes(j));
  /** Scène commune à l'exercice et à la démonstration. `onAct` absent : la scène est montrée, pas manipulable. */
  function stage(v, { onAct, nextAct } = {}) {
    const root = el('div', 'rmStage'); if (v.offline) root.dataset.offline = 'true';
    const screen = el('section', 'rmStageScreen'); screen.append(el('p', 'rmStagePost', v.post));
    const title = el('h3', '', v.title); title.tabIndex = -1; screen.append(title, el('p', '', v.text));
    if (v.facts.length) { const f = el('ul', 'rmStageFacts'); for (const x of v.facts) f.append(el('li', '', x)); screen.append(f); }
    const actions = el('div', 'rmStageActions');
    for (const a of v.actions) {
      const b = onAct ? button('', () => onAct(a.id), '') : el('span');
      b.className = 'rmStageAction' + (a.main ? ' isMain' : '') + (a.slot ? ' isSlot' : ''); b.dataset.act = a.id;
      b.append(el('span', '', a.label)); if (a.note) b.append(el('small', '', a.note));
      if (onAct) { b.disabled = a.disabled === true; if (a.pressed !== undefined) b.setAttribute('aria-pressed', String(a.pressed)); }
      else { if (a.disabled) b.dataset.disabled = 'true'; if (a.pressed) b.dataset.pressed = 'true'; if (a.id === nextAct) { b.dataset.next = 'true'; b.append(el('span', 'rmLearnSr', ' (prochain geste)')); } }
      actions.append(b);
    }
    if (v.actions.length) screen.append(actions);
    const side = el('div', 'rmStageSide');
    if (v.tables) {
      const words = { busy: 'Occupée', free: 'Libre', planned: 'Choisie', mine: 'Installé' }, plan = el('ul', 'rmStagePlan'); plan.setAttribute('aria-label', 'Plan fictif');
      for (const t of v.tables) { const li = el('li'); li.dataset.state = t.state; li.append(el('strong', '', 'T' + t.n), el('small', '', words[t.state])); plan.append(li); } side.append(plan);
    }
    if (v.mirrors.length) { const m = el('dl', 'rmStageMirrors'); for (const x of v.mirrors) { const d = el('div'); d.append(el('dt', '', x.name), el('dd', '', x.text)); m.append(d); } side.append(m); }
    root.append(screen); if (side.childElementCount) root.append(side); return root;
  }
  function openPractice(id, jobId = null) {
    if (!valid() || !practiceAllowed(id)) return false;
    const practice = createPractice(id); let finished = false;
    enter('practice', practice.title, jobId ? toJob(jobId) : toHome).append(el('span', 'rmHubFake', 'Exercice : clients et tables fictifs'));
    const goal = heading(practice.goal, true), steps = el('ol', 'rmHubSteps'), live = el('p', 'rmStageSay'), host = el('div'), end = el('div', 'rmHubEnd');
    live.setAttribute('role', 'status'); content.append(goal, steps, live, host, end);
    function paint(focusId) {
      const v = practice.view(); steps.replaceChildren(...v.steps.map(([label, done]) => { const li = el('li'); li.dataset.done = String(done); li.append(icon(done ? 'check-circle-2' : 'chevron-right'), el('span', '', label)); if (done) li.append(el('span', 'rmLearnSr', ' : fait')); return li; }));
      live.textContent = v.say; host.replaceChildren(stage(v, { onAct: a => { if (valid() && practice.act(a)) paint(a); } })); end.replaceChildren();
      if (v.done) {
        getPlus().done[id] = true; save();
        const message = finished ? '' : celebrate([...milestonesOf(jobId), ['practice', id]], practice.title); finished = true;
        end.append(el('h3', '', message || 'Exercice réussi'), el('p', '', 'Rien n’a été modifié dans le service réel.'));
        const actions = el('div', 'rmHubActions'), next = jobId && checklist(jobId, getPlus()).next;
        if (next) actions.append(button('Étape suivante', () => openItem(jobId, next), 'rmLearnPrimary', 'arrow-up-right'));
        actions.append(button('Refaire l’exercice', () => { practice.restart(); finished = false; paint(); goal.focus({ preventScroll: true }); center.scrollTop = 0; }, 'rmLearnSecondary', 'refresh-cw')); end.append(actions);
      }
      ui.icons();
      if (focusId) { const same = [...host.querySelectorAll('button')].find(b => b.dataset.act === focusId && !b.disabled); (same ?? host.querySelector('h3')).focus({ preventScroll: true }); if (v.done) end.scrollIntoView({ block: 'nearest' }); }
    }
    paint(); goal.focus({ preventScroll: true }); return true;
  }

  // ——— Visite guidée ———
  function openDemo(chapter = 0, index = 0) {
    if (!valid() || !canPresentDemo(role)) return false;
    enter('demo', 'Visite guidée de LiveFloor', toHome).append(el('span', 'rmHubFake', 'Exemple : données fictives'));
    const tabs = el('ol', 'rmDemoChapters'), host = el('div', 'rmDemoHost'), foot = el('div', 'rmDemoFoot');
    tabs.setAttribute('aria-label', 'Chapitres'); content.append(tabs, host, foot);
    let at = Math.max(0, Math.min(DEMO.length, chapter)), step = index;
    DEMO.forEach((c, i) => { const li = el('li'), b = button('', () => { at = i; step = 0; paint(true); }, 'rmDemoChapter'); b.append(el('span', '', String(i + 1)), el('span', '', c.job)); b.setAttribute('aria-label', `Chapitre ${i + 1} : ${c.title}`); li.append(b); tabs.append(li); });
    const prev = button('Précédent', () => go(-1), 'rmLearnSecondary', 'arrow-left'), count = el('span', 'rmDemoCount'), next = button('Suivant', () => go(1), 'rmLearnPrimary');
    foot.append(prev, count, next);
    function go(delta) {
      if (!valid()) return;
      if (at === DEMO.length) { if (delta > 0) return home(); at = DEMO.length - 1; step = SCENARIOS[DEMO[at].id].script.length; return paint(); }
      const total = SCENARIOS[DEMO[at].id].script.length;
      if (delta > 0) { if (step < total) step++; else { const c = DEMO[at]; at++; step = 0; paint(); return void (at === DEMO.length ? celebrate([['visit', 'livefloor']], 'Vous connaissez l’essentiel de LiveFloor.') : celebrate([['chapter', c.id]], c.title)); } } else if (step > 0) step--; else if (at > 0) { at--; step = SCENARIOS[DEMO[at].id].script.length; }
      paint();
    }
    function paint(focus) {
      // Le titre quitté est remplacé : sans relais, le focus tomberait hors de la fenêtre et le clavier s'arrêterait.
      focus ||= host.contains(document.activeElement);
      const plus = getPlus(), saved = at === DEMO.length ? 0 : at; if (plus.demo !== saved) { plus.demo = saved; save(); }
      [...tabs.querySelectorAll('button')].forEach((b, i) => { if (i === at) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); b.dataset.done = String(i < at); });
      host.replaceChildren(); prev.disabled = at === 0 && step === 0;
      if (at === DEMO.length) { host.append(ending()); count.textContent = 'Fin'; next.lastChild.textContent = 'Terminer'; }
      else {
        const c = DEMO[at], f = demoFrame(c.id, step), say = el('div', 'rmDemoSay'), title = heading(c.title, true), text = el('p', '', f.say || c.intro);
        text.setAttribute('role', 'status'); say.append(el('p', 'rmLearnEyebrow', c.job), title, text);
        host.append(say, stage(f.view, { nextAct: f.next })); count.textContent = `Chapitre ${at + 1}, étape ${step + 1} sur ${f.total + 1}`;
        next.lastChild.textContent = step === f.total ? (at === DEMO.length - 1 ? 'Conclure' : 'Chapitre suivant') : 'Suivant';
        if (step === f.total) { const own = button('Essayer moi-même', () => openPractice(c.id), 'rmLearnTextButton'); host.append(own); }
      }
      ui.icons(); if (focus) host.querySelector('h2')?.focus({ preventScroll: true });
      if (step === 0) center.scrollTop = 0; else reveal(host.querySelector('[data-next]'));
    }
    /** Le pied reste collé en bas ; sa hauteur dépend de la police et de la largeur. Le geste annoncé passe au-dessus. */
    function reveal(target) {
      if (!target) return;
      target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      const hidden = target.getBoundingClientRect().bottom + 12 - foot.getBoundingClientRect().top; if (hidden > 0) center.scrollTop += hidden;
    }
    function ending() {
      const box = el('div', 'rmDemoEnd'), h = heading('Ce que l’équipe y gagne', true), list = el('ul', 'rmHubPoints');
      for (const x of ['Chaque client a un seul interlocuteur, et chaque action un auteur.', 'La Réception et la salle voient la même information.', 'La capacité affichée correspond aux salles ouvertes.', 'Aucune table n’est libérée sans confirmation.']) list.append(el('li', '', x));
      box.append(h, list, el('h3', '', 'Sur votre compte'));
      const states = el('ul', 'rmHubSoon'); for (const id of ['team', 'rooms', 'escort', 'plan', 'rush', 'stationPassage', 'stationRooms', 'newScreens']) { const li = el('li'), d = el('div'); d.append(el('strong', '', LESSONS[id].title), badge(status_(id))); li.append(d); states.append(li); }
      box.append(states); return box;
    }
    paint(true); demo = go; return true;
  }
  // Sur le document : la télécommande fonctionne aussi après un clic dans une zone vide.
  const presenter = event => {
    if (!center.open || !valid() || !demo || view !== 'demo' || event.altKey || event.ctrlKey || event.metaKey) return;
    const delta = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key]; if (!delta) return;
    event.preventDefault(); demo(delta);
  };
  document.addEventListener('keydown', presenter);

  const tips = installTips({ role, getPlus, save, valid, caps, ui, screen: ctx.screen, busy: ctx.busy, show(t) {
    if (!ctx.open()) return;
    if (t.practice) openPractice(t.practice); else if (t.lesson) openLesson(t.lesson, null); else if (t.guide && hasGuide(t.guide)) startGuide(t.guide);
  } });
  return Object.freeze({ celebrate, homeSection, openJob, openPractice, openDemo, tips, reset() { view = 'home'; demo = null; center.classList.remove('rmLearningWide'); }, stop() { tips.stop(); document.removeEventListener('keydown', presenter); } });
}
export { readPlus };
