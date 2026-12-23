// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — badges et champ de formulaire des informations client.
// Rendu en chaînes HTML échappées (même approche que ui/employee) : testable sans DOM.
// Le sens est toujours porté par un texte (visible ou masqué) ; l'icône n'est jamais seule.

import {FLAGS, OCCASIONS, OCCASION_NOTE_MAX, mentionBadges, normalizeMentions} from './lf-guest-mentions.mjs?v=rm05b-lf382-mentions1';
import {esc, lfxIcon} from './lf-icons.mjs?v=rm05b-lf382';

/** Liste de badges : fiche client, liste des attendus, Coup de feu, détails. */
export function badgesHTML(mentions, {allergy = '', compact = false} = {}) {
  const badges = mentionBadges(mentions, {allergy});
  if (!badges.length) return '';
  const items = badges.map(b => {
    const text = b.detail ? `${b.label} : ${b.detail}` : b.label;
    const visible = compact && b.key !== 'allergy'
      ? `<span class="lfx-sr">${esc(text)}</span>`
      : `<span class="lfx-badge-t">${esc(text)}</span>`;
    return `<li class="lfx-badge" data-mention="${esc(b.key)}" data-tone="${esc(b.tone)}"${compact ? ` title="${esc(text)}"` : ''}>${lfxIcon(b.icon)}${visible}</li>`;
  }).join('');
  return `<ul class="lfx-badges${compact ? ' lfx-badges--compact' : ''}" aria-label="Informations client">${items}</ul>`;
}

/**
 * Pastilles sur une table du plan : placées en coin, sans recouvrir numéro, rang, état ni alerte.
 * Allergie toujours visible ; au-delà de deux icônes, un compteur « +n » résume le reste.
 */
export function planMarksHTML(mentions, {allergy = ''} = {}) {
  const badges = mentionBadges(mentions, {allergy});
  if (!badges.length) return '';
  const shown = badges.slice(0, 2), rest = badges.length - shown.length;
  const label = badges.map(b => (b.detail && b.key !== 'allergy' ? `${b.label} : ${b.detail}` : b.label)).join(', ');
  return `<span class="lfx-marks" role="img" aria-label="${esc(label)}">${shown.map(b =>
    `<span class="lfx-mark" data-mention="${esc(b.key)}" data-tone="${esc(b.tone)}">${lfxIcon(b.icon)}</span>`).join('')}${
    rest > 0 ? `<span class="lfx-mark lfx-mark--more" aria-hidden="true">+${rest}</span>` : ''}</span>`;
}

/**
 * Champ « Informations optionnelles » pour Création, Modification et Passage.
 * VIP / Habitué : boutons bascule indépendants (aria-pressed). Occasion : groupe radio unique.
 */
export function mentionsFieldsetHTML(mentions, {idPrefix = 'lfx-m', disabled = false, note = ''} = {}) {
  const m = normalizeMentions(mentions), dis = disabled ? ' disabled' : '';
  const flag = key => `<button type="button" class="lfx-toggle" data-mention-flag="${key}" data-tone="${FLAGS[key].tone}" aria-pressed="${m[key]}"${dis}>${lfxIcon(FLAGS[key].icon)}<span>${esc(FLAGS[key].label)}</span></button>`;
  const radio = (key, label, icon) => `<label class="lfx-occ"><input type="radio" name="${esc(idPrefix)}-occ" value="${key}"${(m.occasion ?? '') === key ? ' checked' : ''}${dis}>${icon ? lfxIcon(icon) : ''}<span>${esc(label)}</span></label>`;
  return `<fieldset class="lfx-mentions" data-lfx-mentions${dis}>
  <legend>Informations optionnelles</legend>
  <div class="lfx-flags" role="group" aria-label="Statut du client">${flag('vip')}${flag('regular')}</div>
  <div class="lfx-occs" role="radiogroup" aria-label="Occasion">${radio('', 'Aucune occasion', '')}${
    Object.entries(OCCASIONS).map(([k, o]) => radio(k, o.label, o.icon)).join('')}</div>
  <label class="lfx-occ-note" for="${esc(idPrefix)}-note"${m.occasion === 'other' ? '' : ' hidden'}><span>Précision (facultative)</span>
   <input id="${esc(idPrefix)}-note" type="text" maxlength="${OCCASION_NOTE_MAX}" autocomplete="off" value="${esc(m.occasionNote)}"${dis}></label>
  <p class="lfx-hint">Aucune date de naissance n’est demandée. Les allergies restent affichées en premier.</p>${
    note ? `<p class="lfx-hint lfx-hint--warn" role="note">${esc(note)}</p>` : ''}
</fieldset>`;
}

/** Lecture de l'état saisi (navigateur). */
export function readMentionsFieldset(root) {
  const box = root.matches?.('[data-lfx-mentions]') ? root : root.querySelector('[data-lfx-mentions]');
  if (!box) return normalizeMentions(null);
  const pressed = key => box.querySelector(`[data-mention-flag="${key}"]`)?.getAttribute('aria-pressed') === 'true';
  const occ = box.querySelector('input[type=radio]:checked')?.value || null;
  return normalizeMentions({vip: pressed('vip'), regular: pressed('regular'), occasion: occ, occasionNote: box.querySelector('.lfx-occ-note input')?.value});
}

/** Comportement du champ : bascules, affichage de la précision, notification de changement. */
export function bindMentionsFieldset(root, {onChange = () => {}} = {}) {
  const box = root.matches?.('[data-lfx-mentions]') ? root : root.querySelector('[data-lfx-mentions]');
  if (!box) return () => {};
  const sync = () => {
    const m = readMentionsFieldset(box);
    box.querySelector('.lfx-occ-note').hidden = m.occasion !== 'other';
    onChange(m);
  };
  const click = e => {
    const t = e.target.closest('[data-mention-flag]');
    if (!t || t.disabled) return;
    t.setAttribute('aria-pressed', String(t.getAttribute('aria-pressed') !== 'true'));
    sync();
  };
  box.addEventListener('click', click); box.addEventListener('change', sync); box.addEventListener('input', sync);
  return () => { box.removeEventListener('click', click); box.removeEventListener('change', sync); box.removeEventListener('input', sync); };
}
