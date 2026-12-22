// RM-RECEPTION-UX-FINAL (#360) — services du jour et créneaux proposés à la Réception.
// Aucune règle nouvelle : les horaires viennent du moteur existant (ReservationEngine.getShiftsForDate,
// isServiceOpen) et l'exclusion des créneaux passés de RestoAvailability.allowedAlternative. Le pas
// de 15 minutes est celui de l'écran Restaurant (service-v3-booking-director-choices.js).
// Ce module ne calcule AUCUNE capacité : il liste des heures que le serveur évaluera ensuite.

export const SLOT_STEP = 15;
export const SERVICES = Object.freeze([
  Object.freeze({ key: 'lunch', label: 'Déjeuner', icon: 'sun' }),
  Object.freeze({ key: 'dinner', label: 'Dîner', icon: 'moon' }),
]);

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const pad = value => String(value).padStart(2, '0');
const minutes = time => (TIME.test(time ?? '') ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) : NaN);
const clock = at => pad(Math.floor(at / 60)) + ':' + pad(at % 60);

/** Services d'un jour selon les horaires partagés : { key, label, enabled, start, end }. */
export function servicesForDate(date, engine) {
  const shifts = engine?.getShiftsForDate?.(date) ?? engine?.getShifts?.() ?? {};
  return SERVICES.map(service => {
    const shift = shifts?.[service.key];
    const start = shift?.start, end = shift?.end;
    const valid = shift?.enabled === true && Number.isFinite(minutes(start)) && Number.isFinite(minutes(end)) && minutes(end) >= minutes(start);
    // Fermeture hebdomadaire héritée (week-end midi) : le moteur dit si l'ouverture est réelle.
    const open = valid && engine?.isServiceOpen?.(date, start) !== false;
    return { ...service, enabled: open, start: valid ? start : null, end: valid ? end : null };
  });
}

/** Service qui contient l'heure (ou null). */
export function serviceOf(date, time, engine) {
  const at = minutes(time);
  return servicesForDate(date, engine).find(s => s.enabled && at >= minutes(s.start) && at <= minutes(s.end))?.key ?? null;
}

/** Heures proposables d'un service : pas de 15 min, ouvertes selon le moteur, jamais passées. */
export function serviceSlots({ date, service, engine, availability, today, now }) {
  const entry = servicesForDate(date, engine).find(s => s.key === service);
  if (!entry?.enabled) return [];
  const out = [];
  const start = minutes(entry.start), end = minutes(entry.end);
  for (let at = Math.ceil(start / SLOT_STEP) * SLOT_STEP; at <= end && at < 1440; at += SLOT_STEP) {
    const time = clock(at);
    if (engine?.isServiceOpen?.(date, time) === false) continue;
    if (availability?.allowedAlternative && !availability.allowedAlternative(date, time, today, now)) continue;
    out.push(time);
  }
  return out;
}

/** Premier service encore réservable du jour (ou le premier ouvert). */
export function defaultServiceKey({ date, engine, availability, today, now }) {
  const services = servicesForDate(date, engine).filter(s => s.enabled);
  return (services.find(s => serviceSlots({ date, service: s.key, engine, availability, today, now }).length) ?? services[0])?.key ?? 'lunch';
}
