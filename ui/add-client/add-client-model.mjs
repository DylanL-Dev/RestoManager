// RM-ADD-CLIENT-UX — écran « Ajouter un client » (Restaurant) : modèle sans DOM.
// Maquettes approuvées par Dylan le 23/12/2026 : docs/audits/RM-ADD-CLIENT-UX_MAQUETTES_20261223.md.
//
// Ce module ne calcule AUCUNE capacité ni place restante : l'état de chaque créneau vient de
// l'adaptateur (serveur ou moteur existant). Il ordonne la saisie (qui → quand et combien →
// créneau → table → pour le service), choisit l'alerte unique à afficher et produit la requête.
// Les mentions (VIP, Habitué, occasion) suivent le contrat de ui/live-floor/lf-guest-mentions.mjs.
import { EMPTY_MENTIONS, hasMentions, normalizeMentions, OCCASIONS } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';

// Bornes du formulaire Restaurant actuel (v3-connected.html, booking-draft.js) et de la RPC
// booking_draft_v3 (1 à 50 couverts). Un dépassement est refusé avec un message, jamais coupé.
export const LIMITS = Object.freeze({ name: 100, room: 7, notes: 1000, allergies: 500 });
export const VERDICT_MAX_AGE = 60000; // au-delà, le créneau est relu avant tout enregistrement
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
  conflict: Object.freeze({ label: 'Chambre prise', tone: 'full', pickable: false }),
  toolarge: Object.freeze({ label: 'Trop grand', tone: 'full', pickable: false }),
  held: Object.freeze({ label: 'En cours', tone: 'unknown', pickable: false }),
  closed: Object.freeze({ label: 'Fermé', tone: 'full', pickable: false }),
  stale: Object.freeze({ label: 'À revérifier', tone: 'unknown', pickable: true }),
  pending: Object.freeze({ label: 'Vérification…', tone: 'unknown', pickable: false }),
  unknown: Object.freeze({ label: 'À vérifier', tone: 'unknown', pickable: false }),
});
// Équivalences avec les états serveur de la Réception (ui/reception/slot-board.mjs).
const ALIASES = Object.freeze({ fully_booked: 'full', out_of_service: 'closed', invalid: 'unknown', error: 'unknown', room_conflict: 'conflict', incompatible_capacity: 'toolarge', temporary_hold: 'held' });

export const SLOT_LEGEND = 'Limité : peu de places encore libres sur les tables ouvertes. Affluence : beaucoup d’arrivées au même moment.';

/** Vue d'un créneau : { time, key, label, tone, pickable, selected }. Affluence prime sur Limité. */
export function slotView(slot, selectedTime = null) {
  const raw = ALIASES[slot?.state] ?? slot?.state;
  let key = Object.hasOwn(SLOT_STATES, raw) ? raw : 'unknown';
  if (key === 'available' && slot?.rush === true) key = 'rush';
  else if (key === 'available' && slot?.limited === true) key = 'limited';
  const s = SLOT_STATES[key];
  return { time: String(slot?.time ?? ''), key, label: s.label, tone: s.tone, pickable: s.pickable, selected: s.pickable && slot?.time === selectedTime };
}

/** Ce dont dépend un verdict. La chambre ne compte que pour un client de l'hôtel (conflit). */
export function evaluationContext(state) {
  return { date: state.date, service: state.service, guests: state.guests, kind: state.kind, room: state.kind === 'hotel' ? normalizeRoom(state.room) : '' };
}
export const contextKey = state => JSON.stringify(Object.values(evaluationContext(state)));
export const normalizeRoom = value => String(value ?? '').trim().toUpperCase();

/**
 * Verdict de l'heure choisie. `ok` seulement si une réponse complète existe pour exactement cette
 * saisie, assez récente, et que son état est réservable. Absent, périmé, en erreur ou malformé :
 * `ok: false` avec la raison ; l'appelant attend un verdict neuf et favorable, sinon il n'enregistre pas.
 */
export function verdictFor(evaluation, state, now) {
  if (!TIME.test(state.time ?? '')) return { ok: false, reason: 'time' };
  if (!evaluation || evaluation.status !== 'ready' || !Array.isArray(evaluation.slots)) return { ok: false, reason: 'missing' };
  if (evaluation.key !== contextKey(state)) return { ok: false, reason: 'stale' };
  const age = now - evaluation.at;
  if (!Number.isFinite(age) || age < 0 || age > VERDICT_MAX_AGE) return { ok: false, reason: 'stale' };
  const found = evaluation.slots.filter(s => s?.time === state.time);
  if (found.length !== 1) return { ok: false, reason: 'missing' };
  const { key } = slotView(found[0]);
  if (['available', 'limited', 'rush'].includes(key)) return { ok: true, key };
  return { ok: false, reason: key === 'stale' ? 'stale' : ['unknown', 'pending'].includes(key) ? 'missing' : 'refused' };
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

export function createState({ today, kind = 'hotel', guests = 2, service = 'dinner', date, time, name, room, allergies, notes, mentions } = {}) {
  const text = v => String(v ?? '');
  const n = Number(guests);
  const day = DAY.test(date ?? '') && (!DAY.test(today ?? '') || date >= today) ? date : DAY.test(today ?? '') ? today : '';
  // Un brouillon restauré garde son heure, mais elle reste sans verdict tant qu'elle n'est pas relue.
  return {
    kind: kind === 'exterior' ? 'exterior' : 'hotel', name: text(name), room: text(room),
    date: day, guests: Number.isInteger(n) && n >= 1 && n <= MAX_GUESTS ? n : 2, service,
    time: TIME.test(time ?? '') && (date === undefined || date === day) ? time : null,
    showAllSlots: false, infoOpen: false, allergies: text(allergies), notes: text(notes), mentions: normalizeMentions(mentions ?? EMPTY_MENTIONS),
  };
}

/**
 * Transitions pures. Changer jour, service ou couverts annule l'heure. Changer de chambre ou de type
 * de client garde l'heure affichée, mais son verdict ne vaut plus (contextKey) : il est relu avant
 * tout enregistrement, et l'heure est retirée si la chambre est déjà prise.
 */
export function reduce(state, action) {
  switch (action?.type) {
    case 'kind': {
      const kind = action.value === 'exterior' ? 'exterior' : 'hotel';
      return kind === state.kind ? state : { ...state, kind };
    }
    case 'date': return DAY.test(action.value ?? '') && action.value !== state.date ? { ...state, date: action.value, time: null, showAllSlots: false } : state;
    case 'guests': {
      const n = Math.trunc(Number(action.value));
      return Number.isFinite(n) && n >= 1 && n <= MAX_GUESTS && n !== state.guests ? { ...state, guests: n, time: null } : state;
    }
    case 'service': return action.value && action.value !== state.service ? { ...state, service: action.value, time: null, showAllSlots: false } : state;
    case 'time': return { ...state, time: TIME.test(action.value ?? '') ? action.value : null };
    case 'toggleSlots': return { ...state, showAllSlots: !state.showAllSlots };
    case 'toggleInfo': return { ...state, infoOpen: !state.infoOpen };
    case 'field': {
      if (!['name', 'room', 'allergies', 'notes'].includes(action.field)) return state;
      return { ...state, [action.field]: String(action.value ?? '') };
    }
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
export function recap(state, { tableLabel = '', tableHeld = false, mentionsEnabled = true } = {}) {
  const day = state.date ? shortDayLabel(state.date) : 'Jour à choisir';
  const main = [day, state.time ?? 'Heure à choisir', guestsLabel(state.guests)].join(' · ');
  const mentions = mentionsSummary(state.mentions);
  const sub = [state.kind === 'hotel' ? 'Client hôtel' + (state.room.trim() ? ' · chambre ' + state.room.trim() : '') : 'Client extérieur',
    tableLabel ? tableLabel + (tableHeld ? ' maintenue' : ' proposée') : '', mentions].filter(Boolean).join(' · ');
  const rows = [
    { k: 'Client', v: state.kind === 'hotel' ? 'Hôtel' : 'Extérieur' },
    { k: 'Date', v: state.date ? longDayLabel(state.date) : 'À choisir' },
    { k: 'Heure', v: state.time ?? 'À choisir' },
    { k: 'Couverts', v: guestsLabel(state.guests) },
    ...(mentionsEnabled || mentions ? [{ k: 'VIP, habitué, occasion', v: mentions ? mentions + (mentionsEnabled ? '' : ' · à vérifier') : 'Non renseigné' }] : []),
  ];
  return { main, sub, rows };
}

/** Résumé de la section repliée « Pour le service ». */
export function infoSummary(state) {
  const parts = [state.allergies.trim() && 'Allergie signalée', mentionsSummary(state.mentions), state.notes.trim() && 'Demande notée'].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Allergies, demandes, VIP, occasion';
}

const tooLong = (label, length, max) => `${label} : ${length} caractères pour ${max} au maximum. Raccourcissez le texte.`;
const ANONYMOUS = /^(client[ ]+ext[eé]rieur|sans[ ]+nom|anonyme)$/i; // même règle que booking-draft.js

/**
 * Requête envoyée à l'adaptateur. `verdict` vient de verdictFor() ; sans verdict favorable et frais,
 * la requête est refusée. Aucun texte n'est coupé ; allergies et consignes restent séparées ; aucune
 * table ni capacité n'est transmise.
 */
export function buildRequest(state, { verdict = null, mentionsEnabled = false } = {}) {
  const errors = {};
  const name = String(state.name ?? '').trim();
  const room = normalizeRoom(state.room);
  const notes = String(state.notes ?? '').trim();
  const allergies = String(state.allergies ?? '').trim().replace(/\s*\n\s*/g, ', ');
  const guests = Number(state.guests);
  if (state.kind === 'hotel') {
    if (!room) errors.room = 'Indiquez le numéro de chambre.';
    else if (!/^\d{1,6}[A-Z]?$/.test(room)) errors.room = 'Numéro de chambre invalide (ex. : 225).';
  } else if (!name || ANONYMOUS.test(name)) errors.name = 'Indiquez le nom du client extérieur.';
  if (name.length > LIMITS.name) errors.name = tooLong('Nom', name.length, LIMITS.name);
  if (!Number.isInteger(guests) || guests < 1) errors.guests = 'Indiquez au moins 1 couvert.';
  else if (guests > MAX_GUESTS) errors.guests = 'Au-delà de ' + MAX_GUESTS + ' couverts, organisez le groupe avec le restaurant.';
  if (allergies.length > LIMITS.allergies) errors.allergies = tooLong('Allergies', allergies.length, LIMITS.allergies);
  if (notes.length > LIMITS.notes) errors.notes = tooLong('Demandes et notes', notes.length, LIMITS.notes);
  if (!DAY.test(state.date ?? '')) errors.date = 'Choisissez un jour.';
  if (!TIME.test(state.time ?? '')) errors.time = 'Choisissez un créneau.';
  else if (verdict?.ok !== true) {
    errors.time = verdict?.reason === 'refused' ? 'Ce créneau n’est plus réservable : choisissez-en un autre.' : 'Disponibilité à revérifier avant d’enregistrer.';
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const request = { kind: state.kind, name, guests, date: state.date, service: state.service, time: state.time, notes, ...(state.kind === 'hotel' ? { room } : {}), ...(allergies ? { allergies } : {}) };
  // Mentions envoyées seulement si leur stockage serveur est actif (aucune persistance simulée).
  if (mentionsEnabled && hasMentions(state.mentions)) request.mentions = normalizeMentions(state.mentions);
  return { ok: true, request };
}
