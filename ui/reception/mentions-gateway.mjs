// RM-RECEPTION-UX-FINAL (#360) — mentions client (VIP, Habitué, occasions) via le stockage privé
// proposé dans supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1.PROPOSAL.sql.
// Contrat de forme : ui/live-floor/lf-guest-mentions.mjs (toStorage / fromStorage), sans duplication.
// Tant que les RPC ne sont pas activées (PGRST202), `available` reste faux : rien n'est conservé en
// mémoire ni en stockage local pour faire croire à un enregistrement.
import { EMPTY_MENTIONS, fromStorage, normalizeMentions, sameMentions, toStorage } from '../live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';

export const MENTIONS_RPC = Object.freeze({ read: 'guest_mentions_read_v1', write: 'guest_mentions_write_v1' });
const MAX_READ = 200;

const missing = error => error?.code === 'PGRST202' || error?.code === '42883';
const failure = error => (error instanceof Error ? error : Object.assign(new Error(error?.message || 'Erreur serveur'), error ?? {}));

export function createMentionsGateway({ rpc }) {
  if (typeof rpc !== 'function') throw new TypeError('rpc is required');
  let available = null; // null : inconnu ; true : RPC présentes ; false : en attente d'activation
  const cache = new Map(); // id -> { revision, mentions } lus du serveur uniquement

  async function call(name, args) {
    const { data, error } = await rpc(name, args);
    if (error) {
      if (missing(error)) { available = false; cache.clear(); throw Object.assign(new Error('Mentions client en attente d’activation serveur.'), { code: 'MENTIONS_NOT_PERSISTED' }); }
      throw failure(error);
    }
    return data;
  }

  return {
    get available() { return available; },
    reason: 'Mentions client (VIP, habitué, occasion) non enregistrables : contrat serveur en attente d’activation.',
    entry(id) { return cache.get(id) ?? { revision: 0, mentions: EMPTY_MENTIONS, known: false }; },
    async load(ids) {
      const list = [...new Set(ids)].filter(id => typeof id === 'string');
      if (available === false) return cache;
      const fresh = new Map();
      for (let i = 0; i < Math.max(list.length, 1); i += MAX_READ) {
        const data = await call(MENTIONS_RPC.read, { p_ids: list.slice(i, i + MAX_READ) });
        // Seule une réponse conforme du contrat privé active l'enregistrement des mentions.
        if (!Array.isArray(data)) throw new Error('Mentions client invalides.');
        available = true;
        for (const row of data) {
          if (typeof row?.id !== 'string' || !Number.isInteger(row.revision)) continue;
          fresh.set(row.id, { revision: row.revision, mentions: fromStorage(row.mentions), known: true });
        }
      }
      cache.clear();
      for (const [id, value] of fresh) cache.set(id, value);
      return cache;
    },
    /** Écriture versionnée. Renvoie { changed, revision }. Refus RM001 si un autre poste a modifié. */
    async write(id, before, after, expectedRevision) {
      if (available !== true) throw Object.assign(new Error('Mentions client non enregistrables pour le moment.'), { code: 'MENTIONS_NOT_PERSISTED' });
      const entry = cache.get(id);
      // Revision captured when the form opened, or 0 for an authoritative new booking.
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || (entry && entry.revision !== expectedRevision)) {
        throw Object.assign(new Error('Les informations client ont changé. Rouvrez la réservation.'), { code: 'RM001' });
      }
      if (sameMentions(before ?? entry?.mentions ?? EMPTY_MENTIONS, after)) return { changed: false, revision: expectedRevision };
      const data = await call(MENTIONS_RPC.write, { p_id: id, p_revision: expectedRevision, p_mentions: toStorage(normalizeMentions(after)) });
      if (data?.id !== id || !Number.isInteger(data.revision)) throw new Error('Enregistrement des mentions non confirmé.');
      cache.set(id, { revision: data.revision, mentions: fromStorage(data.mentions), known: true });
      return { changed: true, revision: data.revision };
    },
  };
}
