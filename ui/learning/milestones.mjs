// LF-ONBOARDING-01 — célébrations : chaque réussite d'apprentissage est saluée, jamais une action du vrai service.
/** `party` : confettis la première fois ; `always` : à chaque fois ; sans l'un ni l'autre : message animé seul. */
export const MILESTONES = Object.freeze({
  visit: { title: 'Visite terminée, bravo !', always: true },
  mastered: { title: 'Parcours maîtrisé, bravo !', party: true },
  discovery: { title: 'Prise en main terminée !', party: true },
  practice: { title: 'Exercice réussi, bravo !', party: true },
  guide: { title: 'Guide terminé, bravo !', party: true },
  chapter: { title: 'Chapitre terminé' },
});
/** Écart minimum entre deux animations de confettis : elles ne se superposent jamais. */
export const CHEER_INTERVAL = 12_000;

/** 'party' : message et confettis. 'message' : message seul. null : ce n'est pas une réussite d'apprentissage. */
export function cheerFor(kind, id, plus, { now, reducedMotion = false } = {}) {
  const m = Object.hasOwn(MILESTONES, kind) ? MILESTONES[kind] : null;
  if (!m) return null;
  const due = m.always || (m.party && plus.cheers[kind + '-' + id] !== true);
  return due && !plus.cheersOff && !reducedMotion && !(plus.cheerAt && Math.abs(now - plus.cheerAt) < CHEER_INTERVAL) ? 'party' : 'message';
}

/**
 * Réutilise les confettis existants (`RestoUX.celebrate`, rm-ux-pack.js) sans les recopier. Cette fonction ajoute aussi
 * une bulle « Aperçu » : elle est retirée, et le dessin est placé dans la fenêtre d'aide, sinon il passerait derrière.
 */
export function playConfetti(host, { win = window, doc = document } = {}) {
  if (typeof win.RestoUX?.celebrate !== 'function' || win.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const before = new Set(doc.querySelectorAll('.rm-toast, .rm-confetti'));
  win.RestoUX.celebrate();
  for (const node of doc.querySelectorAll('.rm-toast')) if (!before.has(node)) node.remove();
  const canvas = [...doc.querySelectorAll('.rm-confetti')].find(node => !before.has(node));
  if (!canvas) return false;
  canvas.setAttribute('aria-hidden', 'true'); canvas.style.width = '100%'; canvas.style.height = '100%'; host.append(canvas);
  return true;
}
