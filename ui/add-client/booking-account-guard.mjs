// RM-ADD-CLIENT-UX — frontière de compte autour des RPC de maintien et de confirmation.
//
// booking-draft.js envoie ses appels par le client Supabase de la page. Si le compte ou l'établissement
// change pendant un appel, sa suite (confirmer, libérer, vérifier) partirait avec le nouveau jeton. Le
// serveur la refuse déjà (booking_drafts_v3 est lié à l'utilisateur et à l'établissement) ; cette garde
// empêche en plus l'envoi et ignore toute réponse arrivée après le changement.
// Elle ne modifie ni booking-draft.js, ni une règle, ni les autres RPC. Une page appartient au compte
// qui l'a ouverte : la révocation est définitive jusqu'au rechargement, même si ce compte revient.
//
// Reçus. booking-draft.js garde la clé d'une confirmation dans une entrée sans propriétaire, relue au
// démarrage par le compte présent. Drapeau ON, cette entrée est aussitôt déplacée vers un reçu
// « établissement + utilisateur + clé » : un reçu n'en écrase jamais un autre, n'est supprimé qu'une fois
// son résultat connu, et seul son compte peut le lire ou l'envoyer. Aucune donnée client n'y figure.
// Une confirmation ne part que si son reçu et sa trace durable ont été relus. Sinon elle est refusée avant tout envoi.
import { accountScope, PENDING_KEY, traces, UNPROTECTED_NOTICE } from './add-client-entry.mjs?v=rmac7';

export const GUARDED = Object.freeze(['booking_draft_v3', 'booking_draft_status_v1']);
export { accountScope, PENDING_KEY };
const parse = raw => { try { const v = JSON.parse(raw ?? 'null'); return typeof v?.key === 'string' && v.key && ['confirming', 'committed'].includes(v.phase) ? { key: v.key, phase: v.phase } : null; } catch { return null; } };

function receiptStore(source, scope) {
  const store = () => { try { return source.sessionStorage ?? null; } catch { return null; } };
  const prefix = PENDING_KEY + ':' + scope + ':';
  return {
    /** Déplace l'entrée générale vers le reçu du compte. L'original n'est retiré qu'après relecture. */
    capture() {
      try {
        const s = store(), raw = s?.getItem(PENDING_KEY), value = parse(raw);
        if (!value) return null;
        s.setItem(prefix + value.key, raw);
        if (s.getItem(prefix + value.key) !== raw) return null;
        s.removeItem(PENDING_KEY);
        return value.key;
      } catch { return null; } // stockage plein ou refusé : l'entrée d'origine reste
    },
    list() {
      try { const s = store(); return Array.from({ length: s?.length ?? 0 }, (_, i) => s.key(i)).filter(k => k?.startsWith(prefix)).map(k => parse(s.getItem(k))).filter(Boolean); } catch { return []; }
    },
    has(key) { try { return parse(store()?.getItem(prefix + key))?.key === key; } catch { return false; } },
    /** Clé d'un autre compte, encore présente dans cet onglet. */
    foreign(key) { try { const s = store(); return Array.from({ length: s?.length ?? 0 }, (_, i) => s.key(i)).some(k => k?.startsWith(PENDING_KEY + ':[') && !k.startsWith(prefix) && k.endsWith(':' + key)); } catch { return false; } },
    mark(key) { try { store()?.setItem(prefix + key, JSON.stringify({ key, phase: 'committed' })); } catch { /* le reçu « confirming » reste valable */ } },
    settle(key) { try { store()?.removeItem(prefix + key); } catch { /* il sera revérifié */ } },
  };
}

export function installBookingAccountGuard(source, client, { onRevoke = () => {}, orphan = null } = {}) {
  const scope = accountScope(source);
  if (!scope || typeof client?.rpc !== 'function' || typeof client.auth?.getSession !== 'function') return null;
  const [restaurantId, userId] = JSON.parse(scope), send = client.rpc, receipts = receiptStore(source, scope);
  const trace = traces(source);
  let lost = trace.list(scope).filter(key => !receipts.has(key)); // confirmations d'un onglet fermé ou effacé
  const settle = key => { receipts.settle(key); trace.drop(scope, key); };
  const live = new Set(); // confirmations de cette page : booking-draft.js en connaît l'issue
  let revoked = false, generation = 0;

  function revoke() { if (revoked) return; capture(); revoked = true; generation++; onRevoke(); }
  function check() {
    const seen = source.RestoExpressSnapshotRestaurantId;
    if (!revoked && (accountScope(source) !== scope || (seen != null && seen !== restaurantId))) revoke();
    return !revoked;
  }
  function capture() { const key = receipts.capture(); if (key) live.add(key); }
  /** Range l'entrée générale et solde les confirmations dont booking-draft.js vient de connaître l'issue. */
  function sweep() {
    capture();
    if (!check() || source.RestoBookingDraft?.recoveryState?.() !== null) return;
    for (const key of live) { settle(key); live.delete(key); }
  }
  /** Reçus d'une page précédente du même compte, encore sans conclusion. */
  const waiting = () => (check() ? receipts.list().filter(r => !live.has(r.key)) : []);
  /** Le jeton local peut changer (autre onglet) avant l'événement de la page : on relit la session. */
  async function sameSession() {
    let session = null;
    try { session = (await client.auth.getSession())?.data?.session ?? null; } catch { return false; }
    if (session?.user?.id !== userId) { revoke(); return false; }
    return check();
  }
  const refuse = (message, code, details) => ({ data: null, error: Object.assign(new Error(message), { code, details }) });
  const business = (message, code) => { const out = refuse(message, code, code); out.error.business = true; return out; };
  const review = () => (!check() ? null : lost.length ? 'lost' : orphan?.pending(scope) ? 'orphan' : null);
  const blocked = () => refuse('Le compte connecté a changé. Rechargez la page.', '42501', 'ACCOUNT_CHANGED');
  async function transmit(name, args, options) {
    if (!check() || !await sameSession()) return blocked();
    const mine = generation, response = await send.call(client, name, args, options);
    // Réponse tardive : le nouveau compte n'en voit rien, pas même un succès.
    return mine === generation && await sameSession() ? response : blocked();
  }
  async function guarded(name, args, options) {
    // booking-draft.js vient d'écrire son entrée : elle est rattachée au compte avant tout envoi.
    capture();
    const key = args?.p_key, confirming = String(args?.p_action).startsWith('confirm');
    // Clé non attribuée ou d'un autre compte : ni vérifiée, ni libérée, ni confirmée.
    if (orphan?.owns(key) || (!live.has(key) && receipts.foreign(key))) return refuse('Cette confirmation appartient à un autre compte.', '42501', 'FOREIGN_KEY');
    if (args?.p_action === 'hold' || confirming) {
      if (waiting().length) return refuse('Une confirmation précédente reste à vérifier.', 'RESULT_UNKNOWN', 'RESULT_UNKNOWN');
      if (review()) return business('Contrôlez d’abord la liste des réservations, puis rouvrez cet écran.', 'REVIEW_REQUIRED');
      if (orphan && !orphan.aside()) return business(UNPROTECTED_NOTICE, 'RECEIPT_UNSAVED');
    }
    if (confirming) {
      // Deux preuves relues : le reçu de l'onglet, puis la trace qui survit à sa fermeture.
      if (!receipts.has(key) || !trace.add(scope, key)) return business(UNPROTECTED_NOTICE, 'RECEIPT_UNSAVED');
    }
    const response = await transmit(name, args, options);
    source.setTimeout(sweep, 0); // après la suite immédiate de booking-draft.js
    return response;
  }
  client.rpc = (name, args, options) => (GUARDED.includes(name) ? guarded(name, args, options) : send.call(client, name, args, options));
  for (const name of ['restomanager:notification-context', 'restomanager:supabase-snapshot']) source.addEventListener(name, check);
  source.addEventListener('pagehide', capture);
  source.setInterval(sweep, 500);

  let resolving = null;
  async function resolve() {
    const found = [];
    for (const { key, phase } of waiting()) {
      if (phase === 'committed') { found.push('committed'); continue; }
      // Mêmes RPC et même ordre que la reprise de booking-draft.js : lire l'état, puis libérer un maintien resté ouvert.
      let { data, error } = await transmit('booking_draft_status_v1', { p_key: key });
      if (!error && data?.state === 'pending') ({ data, error } = await transmit('booking_draft_v3', { p_key: key, p_action: 'release' }));
      if (error || !check()) { found.push('unknown'); continue; }
      if (data?.state === 'committed') { receipts.mark(key); found.push('committed'); }
      else if (['released', 'missing', 'expired'].includes(data?.state)) { settle(key); found.push('none'); }
      else found.push('unknown');
    }
    return ['unknown', 'committed', 'none'].find(s => found.includes(s)) ?? null;
  }
  return Object.freeze({
    // Separate, narrow RPC path for initial private mentions; no change to global booking wrapper.
    mentionsRpc(name,args) {
      if(!['guest_mentions_read_v1','guest_mentions_write_v1'].includes(name))return Promise.resolve(blocked());
      return transmit(name,args);
    },
    // Le succès visible ne doit pas dépendre du prochain tick de minuterie.
    settleKnown() {
      capture();
      if (!check() || source.RestoBookingDraft?.recoveryState?.() !== null || live.size !== 1) return;
      const [key] = live; settle(key); live.delete(key);
    },
    scope, check, get valid() { return check(); }, get generation() { return generation; },
    get waiting() { return waiting().length > 0; },
    /** 'unknown' : encore à vérifier ; 'committed' : enregistrée ; 'none' : rien n'a été créé ; null : aucun reçu. */
    resolve() { resolving ??= resolve().finally(() => { resolving = null; }); return resolving; },
    /** La personne a pris connaissance de la réservation enregistrée. */
    acknowledge() { for (const r of waiting()) if (r.phase === 'committed') settle(r.key); },
    /** 'lost' ou 'orphan' : la liste des réservations doit être contrôlée avant toute nouvelle saisie. */
    get review() { return review(); },
    reviewed(kind) { if (!check()) return; if (kind === 'lost') { for (const key of lost) trace.drop(scope, key); lost = []; } else orphan?.acknowledge(scope); },
  });
}
