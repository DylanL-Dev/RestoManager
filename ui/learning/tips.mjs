// LF-ONBOARDING-01 — astuces contextuelles : choix pur, puis une lampe discrète. Aucune donnée client, aucun envoi.
const tip = (id, roles, title, text, extra = {}) => Object.freeze({ id, roles, title, text, ...extra });
export const TIPS = Object.freeze([
  tip('two-options', ['restaurant'], 'Gardez deux propositions', 'Coup de feu montre les deux meilleures tables. Si la première n’est pas prête, la seconde est déjà là.', { screens: ['tables', 'passages'], needs: 'express', practice: 'rush' }),
  tip('resume', ['restaurant'], 'Reprendre après un rechargement', 'Une prise en charge n’est pas perdue si la tablette se recharge : l’employé choisit « Reprendre l’accompagnement ».', { screens: ['tables', 'reservations'], needs: 'escort', practice: 'service' }),
  tip('rooms', ['restaurant'], 'Une salle peut rester en réserve', 'Mettez une salle en réserve les soirs calmes. Elle ne compte plus dans les places ouvertes.', { screens: ['administration'], needs: 'rooms', practice: 'rooms' }),
  tip('ranks', ['restaurant'], 'Les rangs sont facultatifs', 'Sans rangs, vous autorisez directement un employé à voir tout le service.', { screens: ['administration'], needs: 'employees', practice: 'setup' }),
  tip('fullscreen', ['restaurant'], 'Le plan en plein écran', 'Dans Live Floor, le plein écran masque les menus et laisse toute la place aux tables.', { screens: ['tables'], needs: 'liveFloor', lesson: 'plan' }),
  tip('shortcuts', ['restaurant'], 'Retrouver un écran au clavier', 'Appuyez sur Ctrl + K, ou ⌘ + K sur Mac, puis tapez ce que vous cherchez.', { screens: ['tables', 'reservations', 'administration'], keyboard: true }),
  tip('alerts', ['restaurant'], 'Lire n’est pas résoudre', 'Une notification lue reste à traiter. Ouvrez la réservation concernée pour agir.', { screens: ['tables', 'reservations'], guide: 'notifications' }),
  tip('no-table', ['reception'], 'Pas de table à choisir', 'Réservez un créneau : le restaurant attribue la table selon son service.', { screens: ['tables', 'reservations'], practice: 'reception' }),
  tip('recheck', ['reception'], '« À revérifier » n’est pas « libre »', 'Si l’état d’un créneau est incertain, ne le promettez pas. Actualisez ou demandez au restaurant.', { screens: ['tables', 'reservations'], practice: 'reception' }),
  tip('help', ['restaurant', 'reception'], 'Une question pendant le service ?', 'Le bouton Aide répond aux questions courantes et propose des exercices sans risque.', { screens: ['tables', 'reservations', 'administration'], hub: true }),
]);
export const TIP_RULES = Object.freeze({ firstAfter: 45_000, idle: 8_000, between: 4 * 3_600_000, visible: 60_000 });

/** Prochaine astuce à proposer, ou null. `ctx` décrit l'écran ; tout signal de travail en cours l'emporte. */
export function nextTip(ctx, plus) {
  if (plus.tipsOff || ctx.shown || ctx.busy || ctx.offline || ctx.elapsed < TIP_RULES.firstAfter || ctx.idle < TIP_RULES.idle) return null;
  if (plus.tipAt && Math.abs(ctx.now - plus.tipAt) < TIP_RULES.between) return null;
  return TIPS.find(t => t.roles.includes(ctx.role) && plus.tips[t.id] !== true && t.screens.includes(ctx.screen) && (!t.needs || ctx.caps[t.needs] === true) && (!t.keyboard || ctx.keyboard)) ?? null;
}
export const tipsFor = (role, caps = {}) => TIPS.filter(t => t.roles.includes(role) && (!t.needs || caps[t.needs] === true));

/** Lampe flottante de 44 px. Elle ne prend jamais le focus et disparaît si elle recouvre une commande. */
export function installTips({ role, getPlus, save, valid, caps, screen, busy, show, ui, doc = document, win = window }) {
  const started = Date.now();
  let shown = false, touched = started, editing = false, lamp = null, card = null, current = null, hideTimer = 0;
  const { el, button, icon, icons } = ui, passive = { passive: true, capture: true };
  const remove = () => { win.clearTimeout(hideTimer); if (card?.contains(doc.activeElement)) doc.getElementById('rmLearningHelp')?.focus({ preventScroll: true }); lamp?.remove(); card?.remove(); lamp = card = current = null; };
  const covers = () => { const r = lamp.getBoundingClientRect(); return [[r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4], [r.left + 22, r.top + 22]].some(([x, y]) => doc.elementsFromPoint(x, y).some(n => !lamp.contains(n) && n.closest('button, a, input, select, textarea, summary, [role="button"], [draggable="true"]'))); };
  const blocked = () => !valid() || busy() || editing || Boolean(doc.fullscreenElement) || [...doc.querySelectorAll('dialog[open], [role="alertdialog"]')].some(n => n.getClientRects().length && win.getComputedStyle(n).visibility !== 'hidden');
  /** Premier emplacement libre le long des bords bas ; aucun ne convient : pas d'astuce cette fois. */
  const place = () => { const from = win.innerWidth <= 700 ? 88 : 24; for (let up = from; up < win.innerHeight * .6; up += 32) for (const side of ['right', 'left']) { lamp.style.bottom = up + 'px'; lamp.style[side] = ''; lamp.style[side === 'right' ? 'left' : 'right'] = 'auto'; if (side === 'left') lamp.style.left = '12px'; if (!covers()) return true; } return false; };
  function mark(id) { const plus = getPlus(); plus.tips[id] = true; save(); }
  function open() {
    if (!current || blocked()) return remove();
    const t = current; win.clearTimeout(hideTimer);
    card = el('aside', 'rmTipCard'); card.id = 'rmTipCard'; card.setAttribute('aria-labelledby', 'rmTipTitle');
    const head = el('div', 'rmTipHead'), title = el('strong', '', t.title); title.id = 'rmTipTitle'; title.tabIndex = -1;
    const close = button('', () => remove(), 'rmLearnIconButton', 'x'); close.setAttribute('aria-label', 'Fermer l’astuce'); head.append(icon('lightbulb'), title, close);
    const actions = el('div', 'rmTipActions');
    actions.append(button('Compris', () => { mark(t.id); remove(); }, 'rmLearnPrimary'));
    if (t.practice || t.guide || t.lesson || t.hub) actions.append(button('Me montrer', () => { mark(t.id); remove(); show(t); }, 'rmLearnSecondary'));
    const off = button('Ne plus proposer d’astuces', () => { getPlus().tipsOff = true; save(); remove(); }, 'rmLearnTextButton');
    card.append(head, el('p', '', t.text), actions, off);
    lamp.hidden = true; doc.body.append(card); icons(); title.focus({ preventScroll: true });
  }
  function check() {
    if (lamp) { if (blocked()) remove(); return; }
    const now = Date.now(), t = blocked() ? null : nextTip({ role, caps: caps(), screen: screen(), now, shown, busy: false, offline: win.navigator.onLine === false, elapsed: now - started, idle: now - touched, keyboard: win.matchMedia('(pointer: fine)').matches }, getPlus());
    if (!t) return;
    current = t; lamp = button('', open, 'rmTipLamp', 'lightbulb'); lamp.id = 'rmTipLamp'; lamp.setAttribute('aria-label', 'Une astuce : ' + t.title); lamp.title = 'Une astuce';
    doc.body.append(lamp); icons();
    if (!place()) return remove();
    shown = true; getPlus().tipAt = now; save(); hideTimer = win.setTimeout(remove, TIP_RULES.visible);
  }
  const activity = event => { touched = Date.now(); if (event?.key === 'Escape' && card) { event.stopPropagation(); remove(); } };
  const typed = event => { activity(); if (event.isTrusted && !card?.contains(event.target)) { editing = true; remove(); } };
  const scrolled = () => { activity(); if (lamp && !card && covers()) remove(); };
  const moved = () => { editing = false; remove(); };
  doc.addEventListener('pointerdown', activity, passive); win.addEventListener('keydown', activity, true); doc.addEventListener('input', typed, true);
  win.addEventListener('scroll', scrolled, passive); win.addEventListener('restomanager:screen', moved);
  const timer = win.setInterval(check, 5_000);
  return { check, remove, stop() { win.clearInterval(timer); remove(); doc.removeEventListener('pointerdown', activity, passive); win.removeEventListener('keydown', activity, true); doc.removeEventListener('input', typed, true); win.removeEventListener('scroll', scrolled, passive); win.removeEventListener('restomanager:screen', moved); } };
}
