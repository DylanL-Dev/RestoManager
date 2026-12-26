// RM-TABLES-UX — repères client déjà filtrés par le modèle. Ordre, libellés et icônes : ceux de
// ui/live-floor/lf-guest-mentions.mjs (allergie d'abord). Le texte reste toujours lisible ou annoncé.
import { esc, lfxIcon } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';

export function badgesHTML(badges, { compact = false } = {}) {
  if (!badges.length) return '';
  return `<ul class="rmtv-marks" aria-label="Informations client">${badges.map(b => {
    const text = b.detail ? `${b.key === 'allergy' ? 'Allergie' : b.label} : ${b.detail}` : b.label;
    return `<li class="rmtv-mk" data-tone="${esc(b.tone)}"${compact ? ` data-compact title="${esc(text)}"` : ''}>${lfxIcon(b.icon)}<span${compact ? ' class="rmtv-sr"' : ''}>${esc(text)}</span></li>`;
  }).join('')}</ul>`;
}
