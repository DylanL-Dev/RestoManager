// RM-ADD-CLIENT-UX — écran « Ajouter un client » (Restaurant) : modèle sans DOM.
// Maquettes approuvées par Dylan le 23/12/2026 : docs/audits/RM-ADD-CLIENT-UX_MAQUETTES_20261223.md.
//
// Ce module ne calcule AUCUNE capacité ni place restante : l'état de chaque créneau vient de
// l'adaptateur (serveur ou moteur existant). Il ordonne la saisie (qui → quand et combien →
// créneau → table → pour le service), choisit l'alerte unique à afficher et produit la requête.
// Les mentions (VIP, Habitué, occasion) suivent le contrat de ui/live-floor/lf-guest-mentions.mjs.
import { EMPTY_MENTIONS, hasMentions, normalizeMentions, OCCASIONS } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382';

export const MAX_GUESTS = 50;
export const QUICK_GUESTS = 7; // boutons 1 à 7, puis « 8+ » avec saisie exacte
export const PHONE_SLOT_LIMIT = 9; // téléphone : 9 créneaux puis « Voir N autres horaires »
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** États d'un créneau. `state` vient de l'adaptateur ; `limited` et `rush` sont des indications. */
export const SLOT_STATES = Object.freeze({
  available: Object.freeze({ label: 'Disponible', tone: 'ok', pickable: true }),
  limited: Object.freeze({ label: 'Limité', tone: 'few', pickable: true }),
  rush: Object.freeze({ label: 'Affluence', tone: 'rush', pickable: true }),
  full: Object.freeze({ label: 'Complet', tone: 'full', pickable: false }),
  closed: Object.freeze({ label: 'Fermé', tone: 'full', pickable: false }),
  stale: Object.freeze({ label: 'À revérifier', tone: 'unknown', pickable: true }),
  pending: Object.freeze({ label: 'Vérification…', tone: 'unknown', pickable: false }),
  unknown: Object.freeze({ label: 'À vérifier', tone: 'unknown', pickable: false }),
});
// Équivalences avec les états serveur de la Réception (ui/reception/slot-board.mjs).
const ALIASES = Object.freeze({ fully_booked: 'full', out_of_service: 'closed', invalid: 'unknown', error: 'unknown', room_conflict: 'full' });

export const SLOT_LEGEND = 'Limité : peu de places après cette réservation. Affluence : beaucoup d’arrivées au même moment.';

/** Vue d'un créneau : { time, key, label, tone, pickable, selected }. Affluence prime sur Limité. */
export function slotView(slot, selectedTime = null) {
  const raw = ALIASES[slot?.state] ?? slot?.state;
  let key = Object.hasOwn(SLOT_STATES, raw) ? raw : 'unknown';
  if (key === 'available' && slot?.rush === true) key = 'rush';
  else if (key === 'available' && slot?.limited === true) key = 'limited';
  const s = SLOT_STATES[key];
  return { time: String(slot?.time ?? ''), key, label: s.label, tone: s.tone, pickable: s.pickable, selected: s.pickable && slot?.time === selectedTime };
}

export const guestsLabel = n => n + (n > 1 ? ' couverts' : ' couvert');

const pad = v => String(v).padStart(2, '0');
const isoDay = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
export function addDays(date, days) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return isoDay(d); }
const shortDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' });
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export const shortDayLabel = date => shortDay.format(new Date(date + 'T12:00:00Z'));
export const longDayLabel = date => cap(longDay.format(new Date(date + 'T12:00:00Z')));

/** Jours rapides : Aujourd'hui, Demain, le jour suivant ; le calendrier est un champ à part. */
export function quickDays(today) {
  if (!DAY.test(today ?? '')) return [];
  return [0, 1, 2].map(offset => {
    const date = addDays(today, offset);
    const top = offset === 0 ? 'Aujourd’hui' : offset === 1 ? 'Demain' : cap(weekday.format(new Date(date + 'T12:00:00Z')));
    return { date, top, day: shortDayLabel(date) };
  });
}

export function createState({ today, kind = 'hotel', guests = 2, service = 'dinner' } = {}) {
  return {
    kind: kind === 'exterior' ? 'exterior' : 'hotel', name: '', room: '',
    date: DAY.test(today ?? '') ? today : '', guests, service, time: null,
    showAllSlots: false, infoOpen: false, allergies: '', notes: '', mentions: EMPTY_MENTIONS,
  };
}

/** Transitions pures. Changer jour, service ou couverts annule l'heure (elle sera revérifiée). */
export function reduce(state, action) {
  switch (action?.type) {
    case 'kind': return { ...state, kind: action.value === 'exterior' ? 'exterior' : 'hotel' };
    case 'date': return DAY.test(action.value ?? '') && action.value !== state.date ? { ...state, date: action.value, time: null, showAllSlots: false } : state;
    case 'guests': {
      const n = Math.trunc(Number(action.value));
      return Number.isFinite(n) && n >= 1 && n <= MAX_GUESTS && n !== state.guests ? { ...state, guests: n, time: null } : state;
    }
    case 'service': return action.value && action.value !== state.service ? { ...state, service: action.value, time: null, showAllSlots: false } : state;
    case 'time': return { ...state, time: TIME.test(action.value ?? '') ? action.value : null };
    case 'toggleSlots': return { ...state, showAllSlots: !state.showAllSlots };
    case 'toggleInfo': return { ...state, infoOpen: !state.infoOpen };
    case 'field': return ['name', 'room', 'allergies', 'notes'].includes(action.field) ? { ...state, [action.field]: String(action.value ?? '') } : state;
    case 'mentions': return { ...state, mentions: normalizeMentions(action.value) };
    default: return state;
  }
}

/** Créneaux affichés (téléphone : les `limit` premiers, en gardant l'heure choisie visible). */
export function visibleSlots(views, { showAll = false, limit = PHONE_SLOT_LIMIT } = {}) {
  if (showAll || views.length <= limit) return { shown: views, hidden: 0 };
  const shown = views.slice(0, limit);
  const chosen = views.find(v => v.selected);
  if (chosen && !shown.includes(chosen)) shown[limit - 1] = chosen;
  return { shown, hidden: views.length - limit };
}

/**
 * Alerte unique, toujours placée avant le bouton de validation.
 * Seule l'affluence sur l'heure choisie déclenche une alerte ; elle propose le créneau
 * réservable sans affluence le plus proche (après, puis avant). La réservation reste possible.
 */
export function alertFor(views, time) {
  const chosen = views.find(v => v.time === time && v.pickable);
  if (!chosen || chosen.key !== 'rush') return null;
  const at = views.indexOf(chosen);
  const calm = v => v.pickable && v.key !== 'rush' && v.key !== 'stale';
  const alt = views.slice(at + 1).find(calm) ?? views.slice(0, at).reverse().find(calm) ?? null;
  return {
    text: 'Beaucoup d’arrivées vers ' + chosen.time + '. La réservation reste possible.',
    alternative: alt ? alt.time : null,
  };
}

export function mentionsSummary(mentions) {
  const m = normalizeMentions(mentions);
  return [m.vip && 'VIP', m.regular && 'Habitué', m.occasion && OCCASIONS[m.occasion].label].filter(Boolean).join(' · ');
}

/** Récapitulatif fixé au-dessus du bouton : ligne principale, ligne secondaire, lignes PC. */
export function recap(state, { tableLabel = '' } = {}) {
  const day = state.date ? shortDayLabel(state.date) : 'Jour à choisir';
  const main = [day, state.time ?? 'Heure à choisir', guestsLabel(state.guests)].join(' · ');
  const mentions = mentionsSummary(state.mentions);
  const sub = [state.kind === 'hotel' ? 'Client hôtel' + (state.room.trim() ? ' · chambre ' + state.room.trim() : '') : 'Client extérieur',
    tableLabel ? tableLabel + ' gardée pendant la saisie' : '', mentions].filter(Boolean).join(' · ');
  const rows = [
    { k: 'Client', v: state.kind === 'hotel' ? 'Hôtel' : 'Extérieur' },
    { k: 'Date', v: state.date ? longDayLabel(state.date) : 'À choisir' },
    { k: 'Heure', v: state.time ?? 'À choisir' },
    { k: 'Couverts', v: guestsLabel(state.guests) },
    { k: 'Mentions', v: mentions || 'Aucune' },
  ];
  return { main, sub, rows };
}

/** Résumé de la section repliée « Pour le service ». */
export function infoSummary(state) {
  const parts = [state.allergies.trim() && 'Allergie signalée', mentionsSummary(state.mentions), state.notes.trim() && 'Demande notée'].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Allergies, demandes, VIP, occasion';
}

/**
 * Requête envoyée à l'adaptateur. Mêmes bornes que la Réception (ui/reception/booking-flow.mjs) :
 * allergies distinctes des consignes et jamais tronquées ; aucune table ni capacité transmise.
 */
export function buildRequest(state, { selected = null, mentionsEnabled = false } = {}) {
  const errors = {};
  const name = String(state.name ?? '').trim().slice(0, 160);
  const room = String(state.room ?? '').trim().slice(0, 40);
  const notes = String(state.notes ?? '').trim().slice(0, 500);
  const allergies = String(state.allergies ?? '').trim().replace(/\s*\n\s*/g, ', ').slice(0, 200);
  const guests = Number(state.guests);
  if (state.kind === 'hotel') {
    if (!room) errors.room = 'Indiquez le numéro de chambre.';
    else if (!/^[\p{L}\p{N} .\-/]+$/u.test(room)) errors.room = 'Numéro de chambre invalide.';
  }
  if (!Number.isInteger(guests) || guests < 1) errors.guests = 'Indiquez au moins 1 couvert.';
  else if (guests > MAX_GUESTS) errors.guests = 'Au-delà de ' + MAX_GUESTS + ' couverts, organisez le groupe avec le restaurant.';
  if (allergies && notes.length + allergies.length > 440) errors.notes = 'Consignes trop longues : raccourcissez-les pour conserver l’allergie.';
  if (!DAY.test(state.date ?? '')) errors.date = 'Choisissez un jour.';
  if (!TIME.test(state.time ?? '')) errors.time = 'Choisissez un créneau.';
  else if (selected && !selected.pickable) errors.time = 'Ce créneau n’est plus réservable : choisissez-en un autre.';
  if (Object.keys(errors).length) return { ok: false, errors };
  const request = { kind: state.kind, name, guests, date: state.date, time: state.time, notes, ...(state.kind === 'hotel' ? { room } : {}), ...(allergies ? { allergies } : {}) };
  // Mentions envoyées seulement si leur stockage serveur est actif (aucune persistance simulée).
  if (mentionsEnabled && hasMentions(state.mentions)) request.mentions = normalizeMentions(state.mentions);
  return { ok: true, request };
}
