// LF-ONBOARDING-01 — célébrations : uniquement des jalons d'apprentissage, une fois chacun, à rythme limité.
export const MILESTONES = Object.freeze({
  discovery: 'Prise en main terminée. Vous connaissez l’essentiel.',
  practice: 'Premier exercice réussi. Le geste est acquis.',
  setup: 'Configuration fictive terminée. Vous savez préparer une équipe.',
  mastered: 'Parcours maîtrisé. Vous pouvez accompagner un collègue.',
});
export const CHEER_INTERVAL = 10 * 60_000;

/** 'party' : message et animation. 'message' : message seul. null : jalon inconnu ou déjà fêté. */
export function cheerFor(id, plus, { now, reducedMotion = false, blocked = false } = {}) {
  if (!Object.hasOwn(MILESTONES, id) || plus.cheers[id] === true) return null;
  return plus.cheersOff || reducedMotion || blocked || (plus.cheerAt && Math.abs(now - plus.cheerAt) < CHEER_INTERVAL) ? 'message' : 'party';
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
  canvas.setAttribute('aria-hidden', 'true'); host.append(canvas);
  return true;
}
