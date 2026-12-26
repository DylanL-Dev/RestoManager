// RM-RECEPTION-UX-FINAL-SUITE (#360) — jauges « Places libres sur tables ouvertes » de la Réception.
// Consomme le contrat agrégé #384 (Alfred) : RPC rm384_reception_slot_capacity_v1(p_starts), 1 à 8
// instants par appel, réponse [{ start, status, openSeats, freeSeats, observedAt }]. Ce module ne
// calcule AUCUNE capacité : il transmet des instants et ne retient que des valeurs serveur cohérentes.
//  - Seul `status: 'known'` avec 0 ≤ freeSeats ≤ openSeats (entiers) et un `observedAt` frais
//    devient une jauge ; tout le reste (unknown, unavailable, forme invalide, périmé) est « à revérifier ».
//  - RPC absente (PGRST202/42883) ou refusée (42501) : contrat inactif, aucune jauge, aucun chiffre.
//  - Les places physiques ne dépendent pas du nombre de couverts : la lecture est par jour et instant.
//    La compatibilité du groupe ou de la chambre reste le verdict de reception_availability_v1.

export const CAPACITY_RPC = 'rm384_reception_slot_capacity_v1';
export const CAPACITY_LABEL = 'Places libres sur tables ouvertes';
export const CAPACITY_BATCH = 8;

const missing = error => ['PGRST202', '42883', '42501'].includes(error?.code);
const failure = error => (error instanceof Error ? error : Object.assign(new Error(error?.message || 'Erreur serveur'), { code: error?.code }));

/** Valide une ligne serveur pour l'instant demandé. Renvoie une entrée « known » ou « unknown ». */
export function readCapacityEntry(row, requested, { now, staleMs }) {
  const unknown = { state: 'unknown' };
  if (!row || typeof row !== 'object' || Date.parse(row.start) !== requested) return unknown;
  if (row.status !== 'known') return unknown;
  const open = row.openSeats, free = row.freeSeats, observedAt = Date.parse(row.observedAt);
  if (!Number.isSafeInteger(open) || !Number.isSafeInteger(free) || open < 0 || free < 0 || free > open) return unknown;
  // Une observation future (horloge incohérente) ou trop ancienne n'est pas affichée.
  if (!Number.isFinite(observedAt) || observedAt - now > 60000 || now - observedAt > staleMs) return unknown;
  return { state: 'known', open, free, observedAt };
}

export function createCapacityGateway({ rpc, parisInstant, clock = () => Date.now(), online = () => true, staleMs = 120000 }) {
  if (typeof rpc !== 'function' || typeof parisInstant !== 'function') throw new TypeError('rpc and parisInstant are required');
  let active = null; // null : inconnu ; true : contrat présent ; false : absent ou refusé (aucune jauge)

  async function batch(stamps, signal) {
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    let response = rpc(CAPACITY_RPC, { p_starts: stamps.map(at => new Date(at).toISOString()) });
    if (signal && typeof response?.abortSignal === 'function') response = response.abortSignal(signal);
    const { data, error } = await response;
    if (error) {
      if (missing(error)) { active = false; return null; }
      throw failure(error);
    }
    if (!Array.isArray(data) || data.length !== stamps.length) throw Object.assign(new Error('Capacité invalide.'), { code: 'CAPACITY_CONTRACT' });
    active = true;
    return data;
  }

  return {
    label: CAPACITY_LABEL,
    staleMs,
    get active() { return active; },
    /** Lecture d'un jour : { at, date, slots: Map(heure → entrée) } ou null si le contrat est inactif. */
    async read({ date, times }, { signal } = {}) {
      if (active === false) return null;
      if (!online()) throw Object.assign(new Error('Hors connexion'), { code: 'OFFLINE' });
      const stamps = times.map(time => parisInstant(date, time));
      if (stamps.some(at => !Number.isFinite(at))) throw Object.assign(new Error('Date ou heure invalide.'), { code: 'INVALID_INPUT' });
      const groups = [];
      for (let i = 0; i < stamps.length; i += CAPACITY_BATCH) groups.push(stamps.slice(i, i + CAPACITY_BATCH));
      const parts = await Promise.all(groups.map(group => batch(group, signal)));
      if (parts.some(part => part === null)) return null;
      const now = clock();
      const rows = parts.flat();
      return { at: now, date, slots: new Map(times.map((time, i) => [time, readCapacityEntry(rows[i], stamps[i], { now, staleMs })])) };
    },
    /** Entrée affichable maintenant (sinon « unknown ») : fraîcheur revérifiée à chaque rendu. */
    entry(result, time) {
      const value = result?.slots?.get(time);
      if (!value || value.state !== 'known' || !online() || clock() - result.at > staleMs || clock() - value.observedAt > staleMs) return { state: 'unknown' };
      return value;
    },
    isStale: result => !result || !online() || clock() - result.at > staleMs,
    // Relecture à mi-vie : une valeur affichée est rafraîchie avant de devenir « à revérifier ».
    shouldRefresh: result => !result || clock() - result.at > staleMs / 2,
  };
}
