// RM-05B-FULLSCREEN-FIX — formulaires ouverts depuis Live Floor plein écran.
// Présentation seule : ne lit ni n'écrit aucune donnée de service, de plan ou de moteur.
// Pendant le passage Live Floor → Coup de feu (#rmExpress[data-live-floor]) :
//  - rend le document défilable (Live Floor le bloque en style en ligne) ;
//  - borne la fiche visible à la hauteur réellement visible, clavier virtuel compris,
//    pour que son corps défile et que son pied de validation reste visible.
const STYLE_ID = 'rmFullscreenFormsStyle';
const ACTIVE = 'rmFsForms';
const MIN_SHEET = 160;
const MIN_INLINE = 96;
const PHONE_SHEET = 0.72;
const PHONE_SHEET_MAX = 620;

function ensureStyle(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const link = doc.createElement('link');
  link.id = STYLE_ID;
  link.rel = 'stylesheet';
  link.href = new URL('./rm-fullscreen-forms.css?v=rm05bff1', import.meta.url).href;
  doc.head.append(link);
}

export function visibleViewport(win) {
  const vv = win.visualViewport;
  const height = vv ? vv.height : win.innerHeight;
  const top = vv ? vv.offsetTop : 0;
  const bottom = top + height;
  return {top, height, bottom, keyboard: Math.max(0, Math.round(win.innerHeight - bottom))};
}

// Hauteur maximale de la fiche : feuille basse fixe (téléphone) ou panneau dans le flux.
export function sheetMaxHeight({fixed, panelTop, stickyTop, viewport}) {
  if (fixed) return Math.max(MIN_SHEET, Math.round(Math.min(viewport.height * PHONE_SHEET, PHONE_SHEET_MAX, viewport.height - 16)));
  const top = Math.max(panelTop, viewport.top + Math.min(stickyTop, 8));
  // Paysage étroit + clavier : on privilégie le pied visible plutôt qu'une hauteur minimale confortable.
  return Math.max(MIN_INLINE, Math.floor(viewport.bottom - top - 12));
}

export function installFullscreenForms(win = window) {
  const doc = win.document;
  let express = null, frame = 0, active = false, savedScroll = 0, lastKey = null, autoScroll = null, lastKeyboard = 0;
  ensureStyle(doc);

  const panel = () => express && [...express.querySelectorAll(':scope [data-reservation], :scope [data-passage]')]
    .find(node => !node.hidden && node.getClientRects().length);

  function measure() {
    frame = 0;
    const handoff = Boolean(express && !express.hidden && express.hasAttribute('data-live-floor'));
    if (handoff !== active) {
      active = handoff;
      if (active) savedScroll = win.scrollY;
      doc.documentElement.classList.toggle(ACTIVE, active);
      if (!active) {
        express?.style.removeProperty('--rmff-max');
        express?.style.removeProperty('--rmff-kb');
        lastKey = autoScroll = null; lastKeyboard = 0;
        win.scrollTo({top: savedScroll, behavior: 'instant'});
        return;
      }
    }
    if (!active) return;
    const viewport = visibleViewport(win);
    express.style.setProperty('--rmff-kb', viewport.keyboard + 'px');
    const sheet = panel();
    const editor = sheet?.querySelector('[data-installed-editor]');
    const key = sheet ? [sheet.hasAttribute('data-passage') ? 'passage' : 'fiche', express.dataset.rmStep ?? '',
      editor && !editor.hidden ? 'edit' : ''].join(':') : null;
    const style = sheet && win.getComputedStyle(sheet);
    const fixed = style?.position === 'fixed';
    const stickyNode = style?.position === 'sticky' ? sheet : sheet?.closest('[data-workspace]');
    const stickyTop = stickyNode && win.getComputedStyle(stickyNode).position === 'sticky'
      ? parseFloat(win.getComputedStyle(stickyNode).top) || 0 : 0;
    // Changement de fiche : rendre la position d'avant l'ajustement automatique.
    if (key !== lastKey) {
      lastKey = key;
      if (autoScroll !== null) { win.scrollTo({top: autoScroll, behavior: 'instant'}); autoScroll = null; }
      // Une fiche qui dépasse l'écran est amenée à sa position collante pour disposer de la hauteur visible.
      const box = sheet?.getBoundingClientRect();
      if (box && !fixed && box.top > stickyTop && box.top + sheet.scrollHeight > viewport.bottom) {
        autoScroll = win.scrollY;
        win.scrollBy({top: box.top - stickyTop, behavior: 'instant'});
      }
    }
    if (!sheet) return;
    const max = sheetMaxHeight({fixed, panelTop: sheet.getBoundingClientRect().top, stickyTop, viewport});
    express.style.setProperty('--rmff-max', max + 'px');
    // Ouverture du clavier : le champ en cours de saisie est placé en haut de la fiche,
    // au-dessus du pied collant, comme le ferait le navigateur pour une page défilante.
    if (viewport.keyboard !== lastKeyboard) {
      lastKeyboard = viewport.keyboard;
      const field = doc.activeElement;
      if (viewport.keyboard > 0 && field && field !== sheet && sheet.contains(field) && field.matches('input,select,textarea')) {
        const target = (field.closest('label') ?? field).getBoundingClientRect(), box = sheet.getBoundingClientRect();
        const controls = sheet.querySelector(':scope > .rmExpressSheetControls:not([hidden])')?.offsetHeight ?? 0;
        if (target.top < box.top + controls || target.bottom > box.top + max - 64) sheet.scrollTop += target.top - box.top - controls - 8;
      }
    }
  }
  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(measure); };

  function attach(node) {
    express = node;
    new win.MutationObserver(schedule).observe(express, {
      attributes: true, subtree: true,
      attributeFilter: ['hidden', 'data-live-floor', 'data-rm-step', 'data-cf-min']
    });
    schedule();
  }
  const found = doc.getElementById('rmExpress');
  if (found) attach(found);
  else {
    const watch = new win.MutationObserver(() => {
      const node = doc.getElementById('rmExpress');
      if (node) { watch.disconnect(); attach(node); }
    });
    watch.observe(doc.body, {childList: true, subtree: true});
  }
  for (const target of [win, win.visualViewport].filter(Boolean)) {
    target.addEventListener('resize', schedule, {passive: true});
    target.addEventListener('scroll', schedule, {passive: true});
  }
  return {measure, schedule};
}

if (typeof window !== 'undefined' && !window.RestoFullscreenForms) {
  window.RestoFullscreenForms = Object.freeze(installFullscreenForms(window));
}
