// LF-CDF-01 B3b/B3bR1 — Preuve de resynchronisation RÉELLEMENT APPLIQUÉE, côté Responsable.
// LOCAL ET OFF : seul le raccord Express Manager (drapeaux locaux) l'importe.
//
// B3bR1 : l'égalité « état publié == réponse » ne prouve PAS que l'hôte a appliqué CETTE lecture (réponse
// ignorée dont le contenu égale l'affichage, A→B→A pendant l'attente…). La preuve exige donc un MARQUEUR
// D'APPLICATION publié par l'hôte (contrat `RestoSharedApplicationContract === 1`) :
//   window.RestoSharedApplied = {seq, snapshot, syncSequence, revision, context, contextEpoch, appliedMono}
// posé UNIQUEMENT quand applySharedSnapshot publie réellement, `snapshot` étant l'objet exact appliqué.
// Corrélation par IDENTITÉ : le marqueur courant doit désigner l'objet renvoyé par la lecture démarrée
// après la marque, avec une séquence d'application nouvelle, le même objet de contexte, la même époque de
// contexte (hôte ET locale : tout événement de contexte pendant l'attente invalide, A→B→A compris), la même
// session d'authentification, le même service, et l'état publié toujours égal à cette lecture.
// Contrat absent (hôte actuel : proposition NON APPLIQUÉE) ⇒ `available()` faux, aucune preuve (fail closed).
//
// Séquence : monotone au niveau FENÊTRE et toujours supérieure au `lastSeq` du registre partagé, pour
// qu'un remontage du Poste puisse lever une nouvelle dette dès la première lecture suffisante.
// Aucune écriture, aucun minuteur, aucune relance : `request()` seulement sur geste, une lecture à la fois.
import {sharedLedger} from './cdf-release.mjs?v=lfcdf-r1';

const sameOrdered = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
const statusOf = s => s === 'departed' ? 'released' : s;
const windowSeq = new WeakMap();

/** Vrai si l'état publié par l'hôte est exactement celui de `snap` (réponse brute du serveur). Nécessaire, pas suffisant. */
export function publishedEquals(win, snap) {
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.reservations) || !Array.isArray(snap.assignments)) return false;
  if (win.RestoSharedDataLoaded !== true || win.navigator?.onLine === false) return false;
  if (snap.revision === undefined || snap.revision === null || String(win.RestoServiceRevision) !== String(snap.revision)) return false;
  const published = win.RestoSharedReservations;
  if (!Array.isArray(published) || published.length !== snap.reservations.length) return false;
  const tables = new Map();
  for (const a of snap.assignments) { if (!tables.has(a.reservation_id)) tables.set(a.reservation_id, []); tables.get(a.reservation_id).push(a.table_id); }
  const byId = new Map(published.map(r => [r.id, r]));
  if (byId.size !== published.length) return false;
  for (const r of snap.reservations) {
    const p = byId.get(r.id);
    if (!p || statusOf(r.status) !== p.status || (r.edit_version ?? null) !== (p.editVersion ?? null)) return false;
    if (!sameOrdered(p.tableIds, tables.get(r.id) ?? [])) return false;
  }
  return true;
}

/** Contrat hôte du marqueur d'application présent. */
export const applicationContract = win => win?.RestoSharedApplicationContract === 1;

/**
 * @param win       fenêtre de l'hôte Responsable
 * @param frameOf   () => frameKey de l'instantané courant de la façade (service)
 * @param session   () => clé de session d'authentification courante (garde locale) ou null
 * @param ledger    registre des dettes partagé (défaut : celui de la fenêtre)
 */
export function createManagerResync({win = globalThis.window, frameOf, session = () => 'local', ledger = null,
  monotonic = () => globalThis.performance?.now?.() ?? NaN} = {}) {
  const book = ledger ?? sharedLedger(win);
  let last = null, inflight = null, destroyed = false, localEpoch = 0;
  const onContext = () => { localEpoch++; };
  win.addEventListener?.('restomanager:notification-context', onContext);
  function nextSeq() {
    const consumed = book.lastSeq();
    const seq = Math.max(windowSeq.get(win) ?? 0, Number.isSafeInteger(consumed) ? consumed : 0) + 1;
    windowSeq.set(win, seq);
    return seq;
  }
  async function attempt() {
    if (destroyed || !applicationContract(win)) return false;
    const ctx = win.RestoNotificationContext, hostEpoch = win.RestoNotificationContextEpoch, epoch = localEpoch;
    const auth = session(), before = win.RestoSharedApplied, beforeSeq = Number.isSafeInteger(before?.seq) ? before.seq : 0;
    if (!ctx || !auth || !Number.isSafeInteger(hostEpoch) || typeof win.RestoRefreshSharedService !== 'function' || typeof frameOf !== 'function') return false;
    const startFrame = frameOf(), startedMono = monotonic();
    if (!Number.isFinite(startedMono)) return false;
    let snap;
    try { snap = await win.RestoRefreshSharedService(); } catch { return false; }
    const m = win.RestoSharedApplied;
    if (destroyed || !applicationContract(win) || !m || !Object.isFrozen(m)) return false;
    if (!(Number.isSafeInteger(m.seq) && m.seq > beforeSeq) || m.snapshot !== snap) return false;          // CETTE lecture appliquée
    if (!(Number.isFinite(m.appliedMono) && m.appliedMono >= startedMono)) return false;
    if (m.context !== ctx || win.RestoNotificationContext !== ctx) return false;                             // même objet de session
    if (m.contextEpoch !== hostEpoch || win.RestoNotificationContextEpoch !== hostEpoch || localEpoch !== epoch) return false; // A→B→A
    if (session() !== auth) return false;                                                                    // même session d'authentification
    if (!publishedEquals(win, snap)) return false;                                                           // toujours l'état publié
    const frame = frameOf();
    if (typeof frame !== 'string' || frame !== startFrame) return false;                                     // même service
    const completedMono = monotonic();
    if (!(completedMono >= startedMono)) return false;
    last = Object.freeze({seq: nextSeq(), startedMono, completedMono, contextRef: ctx, tenant: ctx.restaurantId, actor: ctx.userId,
      frame, revision: String(snap.revision), application: m.seq});
    return true;
  }
  return Object.freeze({
    available: () => !destroyed && applicationContract(win),
    proof: () => destroyed ? null : last,
    /** Une lecture à la fois ; vrai seulement si une preuve a été émise par CETTE lecture. */
    request() { inflight ??= attempt().finally(() => { inflight = null; }); return inflight; },
    destroy() { destroyed = true; last = null; win.removeEventListener?.('restomanager:notification-context', onContext); }
  });
}
