// Coup de feu « Poste de commande » — départ constaté (libération) depuis Coup de feu.
//
// Liaison au contexte (A1R2) :
//  • Un ticket de confirmation opaque et à usage unique est créé à l'OUVERTURE de la
//    confirmation. Il est lié au contexte (acteur + établissement ou scope salarié
//    serveur, service/frame, jeton de session de l'hôte, génération de montage) et au
//    dossier exact (id, version, UUID des tables, révision).
//  • Avant toute écriture, le dossier est relu dans l'instantané COURANT (`read()`),
//    jamais depuis l'ancienne ligne du DOM, et tout est revérifié. Après la réponse,
//    une post-lecture qui ne correspond plus donne « Résultat à vérifier » : ni faux
//    succès ni nouvel essai automatique.
//  • Tout changement de contexte observé, ou `invalidate()` (déconnexion, fermeture,
//    remontage), augmente la génération : tickets et reçus deviennent invalides pour
//    toujours, même si l'on revient ensuite au même compte ou au même scope.
//
// Responsable / compte Restaurant partagé : seule l'autorité serveur `fb_admin`
// compte (RestoNotificationContext.role), jamais un libellé. Deux chemins :
//  • canonique : ReservationEngine.transition(seated→released) puis
//    RestoChangeSharedStatus, comme le mode complet. Ce RPC ne contrôle que le statut
//    attendu : la version et les tables ne sont revérifiées que côté client, sans
//    garantie atomique (`atomic:false`) ;
//  • quick_release_v1 quand le serveur annonce quick_release===1 : la version renvoyée
//    par CETTE action devient un reçu à usage unique, seul moyen d'afficher « Annuler ».
//    Le serveur reste juge (auteur, version, tables, 8 s).
// Salarié (passerelle PIN) : rights.canRelease + scope serveur, sans annulation. Une
// libération sur place n'a lieu que si le poste fournit `release` et `session`
// (delta B). Sinon, le chemin existant (fiche du poste) est utilisé.

/** Durée d'affichage de « Annuler », plus courte que le délai serveur (8 s après COMMIT). */
export const UNDO_UI_MS = 7000;
/** Délai du reçu côté serveur (quick_release_v1 : clock_timestamp() + 8 s, mesuré au COMMIT). */
export const SERVER_UNDO_MS = 8000;
if (UNDO_UI_MS > SERVER_UNDO_MS) throw Error('UNDO_UI_MS doit rester inférieur au délai serveur.');
/**
 * B1 : refus serveur CERTAIN (aucune écriture) seulement pour des codes connus, comme
 * placement-gateway.classify. Tout le reste (TypeError, réseau, erreur sans code) est un
 * résultat incertain : « à vérifier », jamais de nouvel essai ni d'annulation.
 */
const DEFINITE_CODES = new Set(['42501', '40001', 'PT409', 'RM001', '23P01', '22023', 'PGRST202', '42883']);
export const definiteRefusal = error => Boolean(error) && error.name !== 'TypeError' && DEFINITE_CODES.has(String(error.code ?? ''));

const MESSAGES = Object.freeze({
  forbidden: 'Action réservée aux personnes autorisées par le serveur.',
  scope: 'Aucun rang ni renfort actif pour ce service. Attendez qu’un responsable vous attribue un rang ou un renfort.',
  offline: 'Synchronisation indisponible. Attendez la reconnexion avant de constater ce départ.',
  unconfirmed: 'Confirmez d’abord le départ du client.',
  pending: 'Libération déjà en cours.',
  changed: 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.',
  context: 'Le contexte du service a changé. Vérifiez le plan.',
  verify: 'Résultat à vérifier : le contexte a changé pendant l’envoi. Contrôlez le plan avant toute nouvelle action.',
  handoff: 'Ouvrez la fiche du poste pour constater ce départ.',
  unavailable: 'Libération indisponible sur ce poste.',
  expired: 'Annulation impossible : cette libération a expiré ou le contexte a changé.',
  resync: 'Résultat à vérifier — en attente de synchronisation. Aucune nouvelle libération avant la synchronisation du plan.',
  settling: 'Départ enregistré — actualisation du plan…',
  // B2R1 : réponse du serveur pas encore reçue (dette en vol, éventuellement d'un montage précédent).
  inflight: 'Départ en cours… Réponse du serveur attendue.',
  // B3b : Responsable, chemin serveur versionné (quick_release_v1, CAS edit_version) absent : fail closed.
  atomic: 'Départ indisponible : le serveur n’annonce pas la libération versionnée. Utilisez le mode complet.',
  // B3bR2 : session d'authentification non prouvable pour CETTE demande : rien n'est envoyé.
  session: 'Action indisponible : la session de connexion ne peut pas être vérifiée. Rien n’a été envoyé. Utilisez le mode complet ou reconnectez-vous.',
  // B3bR3 : distinct de « session » — la session peut être valide, c'est l'hôte qui n'a pas le raccord lié.
  bridge: 'Départs indisponibles dans ce Poste : le raccord serveur sécurisé n’est pas encore installé. Rien n’a été envoyé. Utilisez le mode complet.'
});
const fail = (code, message = MESSAGES[code]) => Object.freeze({ok: false, code, message, receipt: null});
/** « Résultat à vérifier » : `acknowledged` = le serveur a répondu (écriture connue, écran non
 *  vérifié) ; `unknown` = erreur sans contexte vérifiable. Jamais de reçu ni de nouvel essai. */
const unverified = mutation => Object.freeze({ok: false, code: 'verify', mutation, message: MESSAGES.verify, receipt: null});
const nonEmpty = v => typeof v === 'string' && v.length > 0;
const sameOrdered = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Identité canonique d'un dossier pour l'écriture, selon le format réel de l'hôte :
 *  • responsable (liveSnapshot) : `editVersion` + `tableIds` ;
 *  • salarié (rm-employee-station model(), L234–257) : `...row` serveur, donc `version` + `table_ids`.
 * Fail closed : version absente/vide, UUID absents, doublons, nombre de numéros différent du
 * nombre d'UUID (table non résolue), ou champ alternatif présent mais en désaccord.
 * Jamais de déduction des UUID depuis les numéros d'affichage.
 */
export function rowIdentity(row, kind) {
  if (!row || typeof row !== 'object') return null;
  const employee = kind === 'employee';
  const version = employee ? row.version : row.editVersion;
  const ids = employee ? row.table_ids : row.tableIds;
  const altVersion = employee ? row.editVersion : row.version;
  const altIds = employee ? row.tableIds : row.table_ids;
  if (altVersion !== undefined && altVersion !== version) return null;
  if (altIds !== undefined && !sameOrdered(altIds, ids)) return null;
  if (!nonEmpty(version) || !Array.isArray(ids) || ids.length === 0 || !ids.every(nonEmpty) || new Set(ids).size !== ids.length) return null;
  const tables = row.tables;
  if (!Array.isArray(tables) || tables.length !== ids.length || !tables.every(Number.isSafeInteger) || new Set(tables).size !== tables.length) return null;
  return Object.freeze({version, tableIds: Object.freeze([...ids]), tables: Object.freeze([...tables])});
}

/**
 * B1R3 — Codes de refus CERTAINS du poste salarié, relevés dans le code réel (lecture seule) :
 *  • 'conflict' : refus serveur (rm-employee-station.mjs L532/L564) ;
 *  • 'denied'   : aucune requête envoyée, jeton absent ou origine refusée (rm-employee-api.mjs L11/L17) ;
 *  • 'disabled' : point d'accès absent (HTTP 404, rm-employee-api.mjs L24).
 * Tout autre résultat non `ok` ('unavailable' = réseau, délai ou JSON illisible ; 'unknown' ; code absent)
 * est INCERTAIN : « à vérifier », sans nouvel essai.
 */
export const EMPLOYEE_REFUSALS = Object.freeze(['conflict', 'denied', 'disabled']);

/**
 * B1R3 — Registre des obligations, en mémoire seulement (aucun stockage, aucune donnée nominative :
 * identifiants, versions et UUID de tables). Interface étroite, injectable par l'hôte pour survivre à
 * un démontage/remontage (contrat B3). Clé = identité logique (tenant, acteur, service), stable même si
 * l'objet de session est renouvelé. Chaque identité a sa propre dette : aucune preuve d'une identité
 * ne résout celle d'une autre.
 */
export function createObligationLedger() {
  const entries = new Map();
  let lastSeq = -Infinity;
  return Object.freeze({
    /** Plus grande séquence de preuve déjà consommée (toutes identités) : une preuve ne sert qu'une fois. */
    lastSeq: () => lastSeq,
    consume: seq => { if (seq > lastSeq) lastSeq = seq; },
    peek: identity => entries.get(identity) ?? null,
    entry(identity) {
      if (!entries.has(identity)) entries.set(identity, {awaiting: null, rows: new Map()});
      return entries.get(identity);
    },
    clear: identity => { entries.delete(identity); }
  });
}

/**
 * Registre partagé par défaut : un par fenêtre hôte, en MÉMOIRE (WeakMap sur l'objet fenêtre). Un
 * démontage/remontage dans la même fenêtre retrouve donc les dettes ; un rechargement complet les
 * perd (l'hôte repart alors de RestoSharedDataLoaded=false, voir contrat B3). Aucun stockage.
 */
const ledgers = new WeakMap();
export function sharedLedger(win) {
  if (!win || (typeof win !== 'object' && typeof win !== 'function')) return createObligationLedger();
  if (!ledgers.has(win)) ledgers.set(win, createObligationLedger());
  return ledgers.get(win);
}

const deny = (reason, extra = {}) => Object.freeze({allowed: false, path: null, undo: false, atomic: false, reason, message: MESSAGES[reason], ...extra});

/** Clé du service courant : un reçu du déjeuner ne vaut jamais pour le dîner. */
export function frameKey(snapshot) {
  if (snapshot?.employeeScope) return JSON.stringify(['employee-frame', snapshot.employeeScope.start, snapshot.employeeScope.end]);
  const s = snapshot?.service;
  const day = snapshot?.capacityService?.day ?? snapshot?.now?.date ?? null;
  return s ? JSON.stringify(['service', day, s.key ?? null, s.start ?? null, s.end ?? null]) : JSON.stringify(['none', day]);
}

/**
 * @param win     fenêtre (globaux RestoManager)
 * @param read    () => instantané COURANT (responsable : liveSnapshot ; salarié : employee.read par défaut)
 * @param session () => jeton opaque de session/montage de l'hôte, qui change à chaque connexion
 *                (salarié : employee.session par défaut). Absent ⇒ aucune écriture.
 */
export function createReleaseController({win = globalThis.window, employee = null, read = null, session = null, now = () => Date.now(),
  monotonic = () => globalThis.performance?.now?.() ?? NaN, acceptVersion = nonEmpty, resyncProof = null, ledger = null,
  requireAtomic = false, bindSession = null} = {}) {
  // B3bR2 : `bindSession` (Responsable ON) — () => {session, user} | null. Si fourni, chaque envoi (départ,
  // annulation) passe UNIQUEMENT par le commit lié de l'hôte (RestoCommitSharedQuickReleaseBound, contrat
  // RestoBoundCommitContract === 1) avec la session attendue ; ticket, reçu et réponse sont liés à cette session.
  // Session absente, différente de celle du ticket/reçu, ou réponse d'une autre session : refus ou « à vérifier ».
  const bound$ = typeof bindSession === 'function';
  const binding = () => { if (!bound$) return null; try { const b = bindSession(); return b && typeof b.session === 'string' && b.session && typeof b.user === 'string' && b.user ? b : null; } catch { return null; } };
  // B3b : requireAtomic (Responsable ON) — seul le chemin versionné réellement atomique est permis ;
  // jamais de repli sur le canonique `atomic:false` (statut seul).
  const readNow = read ?? (employee?.read ? () => employee.read() : () => null);
  const sessionNow = session ?? (typeof employee?.session === 'function' ? () => employee.session() : () => null);
  const tickets = new WeakMap();
  const receipts = new WeakMap();
  const pending = new Set();
  let generation = 0;
  let observedKey;
  let observedSession;
  // B1R2 — Après un résultat incertain, toute nouvelle opération est refusée jusqu'à une PREUVE
  // EXPLICITE de resynchronisation fournie par l'hôte (`resyncProof`) :
  //   {seq, startedMono, completedMono, scope, session, frame, tenant?, actor?}
  //   • resynchronisation DÉMARRÉE après la marque d'incertitude et après le début de la génération
  //     courante (horloge monotone), terminée avant maintenant ;
  //   • `seq` entier strictement croissant, supérieur à celui connu lors de la marque ;
  //   • liée au scope, à la session, au service (frameKey) et, Responsable, au tenant et à l'acteur courants.
  // Aucun repli faible (horodatage, révision, liste) : sans fournisseur de preuve, fail closed.
  // Une preuve acceptée lève le verrou : pas de verrou permanent, aucune réémission automatique.
  // B1R3 : la dette (attente de preuve, lignes en attente de projection) est tenue PAR IDENTITÉ
  // logique dans un registre injectable. Chaque mount a sa propre génération : une preuve doit avoir
  // démarré après la marque ET après le début de la génération courante de CE contrôleur (un remontage
  // exige donc une nouvelle preuve réelle).
  const book = ledger ?? sharedLedger(win);
  let genStartedMono = monotonic();
  const readProof = () => { if (typeof resyncProof !== 'function') return null; try { return resyncProof() ?? null; } catch { return null; } };
  /** Marque = instant monotone + séquence de preuve connue à cet instant. */
  const markNow = () => { const p = readProof(); return Object.freeze({mono: monotonic(), seq: Number.isSafeInteger(p?.seq) ? p.seq : null}); };
  function markUncertain(identity) { if (identity) book.entry(identity).awaiting = markNow(); }
  /** Preuve authentique pour l'état COURANT (indépendamment d'une marque). */
  function proofBase(state, p) {
    const t = monotonic(), s = state.snapshot;
    if (s?.loaded !== true || s.fresh !== true || !online()) return false;
    if (!p || !Number.isSafeInteger(p.seq) || !Number.isFinite(p.startedMono) || !Number.isFinite(p.completedMono)) return false;
    if (!Number.isFinite(t) || !Number.isFinite(genStartedMono) || !(p.startedMono >= genStartedMono)) return false;
    if (!(p.completedMono >= p.startedMono) || !(p.completedMono <= t)) return false;
    if (!(p.seq > book.lastSeq())) return false;
    if (!state.ctx || !state.token || p.session !== state.token || p.scope !== s.scope || p.frame !== frameKey(s)) return false;
    if (!employee && (p.tenant !== state.ctx.tenant || p.actor !== state.ctx.actor)) return false;
    return true;
  }
  /** La preuve a démarré strictement après la marque et porte une séquence plus récente. */
  const after = (p, m) => Number.isFinite(m?.mono) && p.startedMono > m.mono && (m.seq === null || p.seq > m.seq);
  /**
   * Applique une éventuelle preuve à la dette de l'identité COURANTE uniquement : l'attente et chaque
   * tombstone dont la marque précède le démarrage de la preuve sont résolus. Une autre identité n'est
   * jamais touchée ; la preuve est consommée (séquence) dès qu'elle a résolu quelque chose.
   */
  function settleWithProof(state) {
    const entry = state.ctx ? book.peek(state.ctx.identity) : null;
    if (!entry || (!entry.awaiting && !entry.rows.size)) return;
    const p = readProof();
    if (!proofBase(state, p)) return;
    let used = false;
    if (entry.awaiting && after(p, entry.awaiting)) { entry.awaiting = null; used = true; }
    for (const [id, tomb] of entry.rows) if (!tomb.inflight && after(p, tomb.mark)) { entry.rows.delete(id); used = true; }
    if (used) book.consume(p.seq);
    if (!entry.awaiting && !entry.rows.size) book.clear(state.ctx.identity);
  }
  /** Vrai tant que l'identité COURANTE attend une preuve. */
  function proofMissing(state) {
    if (!state.ctx || !book.peek(state.ctx.identity)?.awaiting) return false;
    settleWithProof(state);
    return Boolean(book.peek(state.ctx.identity)?.awaiting);
  }
  const versionOf = row => employee ? row?.version : row?.editVersion;
  /**
   * Ligne en attente de projection (tombstone) pour l'identité courante. Résolue seulement par une
   * projection CANONIQUE de l'effet demandé, instantané chargé et frais : `released` à la version
   * exacte renvoyée ; sans version renvoyée, `released` à une version différente de celle envoyée.
   * Ligne absente (projection partielle, filtrée, vide) ou autre état, même à une autre version : le
   * tombstone est CONSERVÉ, jusqu'à cette projection ou une preuve démarrée après lui.
   */
  function stillSettling(state, id) {
    const rows = state.ctx ? book.peek(state.ctx.identity)?.rows : null;
    const tomb = rows?.get(id);
    if (!tomb) return false;
    if (tomb.inflight) return true;              // réponse inconnue : rien ne résout une dette en vol
    const row = rowOf(state.snapshot, id);
    const resolved = row?.status === 'released' && state.snapshot?.loaded === true && state.snapshot.fresh === true &&
      (tomb.releaseVersion ? versionOf(row) === tomb.releaseVersion : versionOf(row) !== tomb.version);
    if (resolved) { rows.delete(id); if (!rows.size && !book.peek(state.ctx.identity)?.awaiting) book.clear(state.ctx.identity); return false; }
    settleWithProof(state);
    return Boolean(book.peek(state.ctx.identity)?.rows.has(id));
  }
  /** Dette en vol (réponse inconnue) pour l'identité courante. */
  const inflightRow = (state, id) => Boolean(state.ctx && book.peek(state.ctx.identity)?.rows.get(id)?.inflight);
  const uncertain = (mutation, identity) => { markUncertain(identity); return unverified(mutation); };

  const online = () => win?.navigator?.onLine !== false;
  const quickCapable = () => win?.RestoServiceCapabilities?.quick_release === 1 && (bound$
    ? win?.RestoBoundCommitContract === 1 && typeof win?.RestoCommitSharedQuickReleaseBound === 'function' && Number.isInteger(win?.RestoNotificationContextEpoch)
    : typeof win?.RestoCommitSharedQuickRelease === 'function');
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  /** Envoi quick_release_v1. Mode lié : session ET acteur du ticket/reçu exigés AU MOMENT de l'envoi ; contexte hôte,
   *  acteur, restaurant et rôle capturés transmis pour recontrôle hôte après ses attentes ; réponse liée aux deux. */
  async function commitQuick(args, expected) {
    if (!bound$) return win.RestoCommitSharedQuickRelease(args);
    const b = binding();
    // Époque de contexte monotone : A→B→A (même objet réutilisé ou non) entre billet et envoi ⇒ rien n'est envoyé.
    const sameEpoch = () => Number.isInteger(expected.epoch) && win?.RestoNotificationContextEpoch === expected.epoch && win?.RestoNotificationContext === expected.hostCtx;
    if (!b || b.session !== expected.session || b.user !== expected.user || !sameEpoch())
      throw Object.assign(Error(MESSAGES.session), {code: 'SESSION_UNBOUND', notSent: true});
    const res = await win.RestoCommitSharedQuickReleaseBound({...args, expectedSession: b.session, expectedUser: b.user,
      expectedContext: expected.hostCtx, expectedEpoch: expected.epoch, expectedTenant: expected.tenant, expectedRole: 'fb_admin'});
    // Réponse tardive, d'une autre session ou d'un autre acteur, ou version illisible ⇒ incertain, aucun reçu.
    const now$ = binding();
    if (!res || typeof res !== 'object' || res.session !== b.session || res.actor !== b.user || typeof res.version !== 'string' ||
      !UUID.test(res.version) || now$?.session !== b.session || now$?.user !== b.user || !sameEpoch())
      throw Object.assign(Error('réponse non liée'), {code: 'SESSION_REPLY'});
    return res.version;
  }
  // « Rien envoyé » seulement sur PREUVE explicite pré-envoi (jamais déduit d'un code seul).
  const notSent = error => error?.code === 'SESSION_UNBOUND' && error?.notSent === true;

  /** Contexte d'autorité courant, ou null. Ne lit que des valeurs fournies par le serveur. */
  function contextOf(snapshot) {
    if (!snapshot?.loaded) return null;
    if (employee) {
      const rights = snapshot.employeeRights;
      if (typeof snapshot.scope !== 'string' || !snapshot.scope || !rights?.defaultScope) return null;
      return {kind: 'employee', key: JSON.stringify(['employee', snapshot.scope, frameKey(snapshot)]),
        identity: JSON.stringify(['employee', rights.employeeId ?? snapshot.scope, frameKey(snapshot)])};
    }
    const c = win?.RestoNotificationContext;
    if (!c || c.role !== 'fb_admin' || !c.restaurantId || !c.userId || win.RestoReception) return null;
    if (win.RestoExpressSnapshotRestaurantId !== c.restaurantId) return null;
    const scope = JSON.stringify([c.restaurantId, c.userId]);
    if (snapshot.scope !== scope) return null;
    return {kind: 'manager', tenant: c.restaurantId, actor: c.userId, key: JSON.stringify(['manager', scope, frameKey(snapshot)]),
      identity: JSON.stringify(['manager', c.restaurantId, c.userId, frameKey(snapshot)])};
  }

  /** Lit l'état courant et rend tout changement de contexte observé irréversible. */
  function observe() {
    const snapshot = readNow();
    const ctx = contextOf(snapshot);
    const token = sessionNow() ?? null;
    const key = ctx?.key ?? 'none';
    if (observedKey !== undefined && (key !== observedKey || token !== observedSession)) { generation++; genStartedMono = monotonic(); }
    observedKey = key; observedSession = token;
    return {snapshot, ctx, token, generation};
  }
  const sameBinding = (state, bound) => state.ctx && state.token && state.generation === bound.generation &&
    state.ctx.key === bound.key && state.token === bound.session;

  function rowOf(snapshot, id) {
    return (snapshot?.reservations ?? []).find(item => item.id === id) ?? null;
  }

  function evaluate(state, reservationId) {
    if (bound$ && !binding()) return deny('session');
    const {snapshot, ctx, token} = state;
    if (!ctx) {
      if (employee && snapshot?.loaded && !snapshot?.employeeRights?.defaultScope) return deny('scope');
      return deny(employee && !snapshot?.scope ? 'scope' : 'forbidden');
    }
    // Envoi en cours dans CE contrôleur : code historique « pending » ; dette en vol d'un autre montage :
    // « inflight » (aucun ACK) ; ACK réel sans projection : « settling » ; résultat inconnu : « resync ».
    if (pending.has(reservationId)) return deny('pending');
    if (inflightRow(state, reservationId)) return deny('inflight');
    if (proofMissing(state)) return deny('resync');
    if (stillSettling(state, reservationId)) return deny('settling');
    const found = rowOf(snapshot, reservationId);
    const identity = found?.status === 'seated' ? rowIdentity(found, employee ? 'employee' : 'manager') : null;
    const seated = Boolean(identity);
    const row = seated ? Object.freeze({id: found.id, status: found.status, source: found, ...identity}) : null;
    if (employee) {
      if (snapshot.employeeRights.canRelease !== true) return deny('forbidden');
      if (snapshot.fresh !== true || !online()) return deny('offline');
      if (!seated) return deny('changed');
      if (typeof employee.release === 'function' && token) return Object.freeze({allowed: true, path: 'employee', undo: false, atomic: false, reason: null, message: '', row});
      if (typeof employee.openReservation === 'function') return Object.freeze({allowed: true, path: 'employee-handoff', undo: false, atomic: false, reason: null, message: '', row});
      return deny('unavailable');
    }
    if (!token) return deny('forbidden');
    if (snapshot.fresh !== true || !online() || win?.RestoSupabaseReady !== true) return deny('offline');
    if (!seated) return deny('changed');
    if (quickCapable()) return Object.freeze({allowed: true, path: 'quick_release_v1', undo: true, atomic: true, reason: null, message: '', row});
    // B3bR2 : serveur versionné annoncé mais hôte sans commit lié à la session ⇒ refus explicite, rien n'est envoyé.
    if (bound$ && win?.RestoServiceCapabilities?.quick_release === 1) return deny('bridge');
    if (requireAtomic) return deny('atomic');
    if (typeof win?.RestoChangeSharedStatus === 'function') return Object.freeze({allowed: true, path: 'canonical', undo: false, atomic: false, reason: null, message: '', row});
    return deny('unavailable');
  }

  /** Affichage seulement (activer ou non le bouton). Ne crée aucun ticket. */
  function availability(reservationId) {
    const {row, ...result} = evaluate(observe(), reservationId);
    return Object.freeze(result);
  }

  /** À appeler à l'OUVERTURE de la confirmation. Renvoie un ticket opaque à usage unique. */
  function open(reservationId) {
    const state = observe();
    const a = evaluate(state, reservationId);
    if (!a.allowed) return Object.freeze({ok: false, code: a.reason, message: a.message, ticket: null});
    const ticket = Object.freeze(Object.create(null));
    tickets.set(ticket, Object.freeze({
      key: state.ctx.key, session: state.token, generation: state.generation, path: a.path,
      reservationId: a.row.id, version: a.row.version, tableIds: a.row.tableIds,
      tables: a.row.tables, revision: state.snapshot.revision ?? null,
      tenant: state.ctx.tenant ?? null, actor: state.ctx.actor ?? null, identity: state.ctx.identity,
      authSession: binding()?.session ?? null, authUser: binding()?.user ?? null, hostCtx: win?.RestoNotificationContext ?? null,
      hostEpoch: Number.isInteger(win?.RestoNotificationContextEpoch) ? win.RestoNotificationContextEpoch : null
    }));
    return Object.freeze({ok: true, code: 'opened', message: '', ticket, path: a.path, undo: a.undo, atomic: a.atomic});
  }

  /** Fermeture sans confirmer : le ticket est détruit. */
  function cancel(ticket) { if (ticket && typeof ticket === 'object') tickets.delete(ticket); }

  /** Revérification complète sur l'instantané courant, juste avant l'écriture. */
  function recheck(bound) {
    const state = observe();
    if (!sameBinding(state, bound)) return {error: fail('context')};
    const a = evaluate(state, bound.reservationId);
    if (!a.allowed) return {error: fail(a.reason === 'scope' ? 'context' : a.reason)};
    if (a.path !== bound.path) return {error: fail('context')};
    const row = a.row;
    if (row.version !== bound.version || !sameOrdered(row.tableIds, bound.tableIds) || !sameOrdered(row.tables, bound.tables) ||
        (bound.revision !== null && (state.snapshot.revision ?? null) !== bound.revision)) return {error: fail('changed')};
    return {state, row};
  }

  /** Post-lecture après la réponse : faux ⇒ « Résultat à vérifier ». */
  function stillBound(bound) {
    const state = observe();
    if (!sameBinding(state, bound)) return false;
    if (employee) {
      const r = state.snapshot.employeeRights;
      return state.snapshot.fresh === true && online() && r?.canRelease === true && Boolean(r.defaultScope);
    }
    return state.snapshot.fresh === true && online() && win?.RestoSupabaseReady === true;
  }

  async function confirm(ticket) {
    const bound = ticket && typeof ticket === 'object' ? tickets.get(ticket) : undefined;
    if (!bound) return fail('unconfirmed');
    tickets.delete(ticket);
    if (bound.path === 'employee-handoff') return fail('handoff');
    if (pending.has(bound.reservationId)) return fail('pending');
    const checked = recheck(bound);
    if (checked.error) return checked.error;
    pending.add(bound.reservationId);
    // B2 : dette « en vol » inscrite dans le registre partagé AVANT l'appel (identité, ligne, version).
    // Elle survit au démontage/remontage et à toute resynchronisation : aucun autre contrôleur de la
    // même fenêtre ne peut réémettre sur cette ligne tant que la réponse n'est pas connue.
    const rows = book.entry(bound.identity).rows;
    const inflight = Object.freeze({version: bound.version, releaseVersion: null, mark: markNow(), inflight: true});
    rows.set(bound.reservationId, inflight);
    let result;
    try {
      result = employee ? await releaseAsEmployee(bound, checked.row) : await releaseAsManager(bound, checked);
    } catch {
      result = uncertain('unknown', bound.identity);
    } finally {
      pending.delete(bound.reservationId);
    }
    // Transition ATOMIQUE (synchrone) de l'entrée exacte, même si ce montage a été détruit entre-temps :
    //  • écriture connue ou incertaine ⇒ tombstone ordinaire (projection canonique ou preuve postérieure) ;
    //  • refus certain ou échec avant tout appel ⇒ seule CETTE entrée est retirée.
    const live = book.entry(bound.identity).rows;
    if (live.get(bound.reservationId) === inflight) {
      if (result.ok || result.code === 'verify')
        live.set(bound.reservationId, Object.freeze({version: bound.version,
          releaseVersion: result.receipt?.releaseVersion ?? null, mark: markNow()}));
      else live.delete(bound.reservationId);
      if (!live.size && !book.peek(bound.identity)?.awaiting) book.clear(bound.identity);
    }
    return result;
  }

  async function releaseAsEmployee(bound, row) {
    let result;
    try {
      // Commande canonique : version et UUID du ticket ouvert (identiques au recheck). Le
      // sceau de session reste côté hôte : le wrapper B le capture lui-même, rien n'est exposé.
      result = await employee.release(Object.freeze({reservationId: bound.reservationId, version: bound.version, tableIds: [...bound.tableIds]}));
    } catch (error) {
      return definiteRefusal(error) ? fail('server', error?.message || 'Action indisponible.') : uncertain('unknown', bound.identity);
    }
    // B2 : un refus certain reste certain même si le contexte a changé (aucune écriture) ; seul un
    // succès ou un résultat inconnu hors contexte devient « à vérifier ».
    if (result?.ok !== true && EMPLOYEE_REFUSALS.includes(result?.code))
      return fail('server', result.code === 'conflict' ? 'Le dossier a changé ou la table est indisponible.' : 'Action indisponible.');
    if (!stillBound(bound)) return uncertain('acknowledged', bound.identity);
    if (result?.ok !== true) {
      // B1R3 : seul un refus connu est certain ; tout autre résultat non `ok` est incertain.
      if (!EMPLOYEE_REFUSALS.includes(result?.code)) return uncertain('unknown', bound.identity);
      return fail('server', result.code === 'conflict' ? 'Le dossier a changé ou la table est indisponible.' : 'Action indisponible.');
    }
    return Object.freeze({ok: true, code: 'released', message: '', receipt: null});
  }

  async function releaseAsManager(bound, {state, row}) {
    const engine = win.ReservationEngine;
    if (!engine) return fail('unavailable');
    const transition = engine.transition(row.source, 'released', new Date(now()).toISOString(), state.snapshot.reservations);
    if (!transition.valid) return fail('server', transition.error);
    const startedAt = now(), startedMono = monotonic();
    let version;
    try {
      if (bound.path === 'quick_release_v1')
        version = await commitQuick({reservationId: bound.reservationId, version: bound.version, tableIds: [...bound.tableIds]}, {session: bound.authSession, user: bound.authUser, hostCtx: bound.hostCtx, epoch: bound.hostEpoch, tenant: bound.tenant});
      else await win.RestoChangeSharedStatus(row.source, 'released');
    } catch (error) {
      if (notSent(error)) return fail('session');
      return definiteRefusal(error) ? fail('server', error?.message || 'Libération impossible. Vérifiez le plan.') : uncertain('unknown', bound.identity);
    }
    // Réponse reçue : l'écriture est connue, mais sans contexte et instantané frais prouvés,
    // aucun succès ni reçu utilisable n'est rendu.
    if (!stillBound(bound)) return uncertain('acknowledged', bound.identity);
    let receipt = null;
    // Reçu éligible seulement : chemin quick_release_v1 encore annoncé par le serveur, version
    // renvoyée par CETTE action (chaîne non vide, différente de la version envoyée). Aucun reçu synthétique.
    if (bound.path === 'quick_release_v1' && quickCapable() && nonEmpty(version) && acceptVersion(version) && version !== bound.version) {
      receipt = Object.freeze({kind: 'quick_release_v1', reservationId: bound.reservationId, tables: bound.tables,
        tableIds: bound.tableIds, releaseVersion: version, tenant: bound.tenant, actor: bound.actor,
        startedAt, expiresAt: startedAt + UNDO_UI_MS});
      receipts.set(receipt, {authSession: bound.authSession, authUser: bound.authUser, hostCtx: bound.hostCtx, hostEpoch: bound.hostEpoch, key: bound.key, session: bound.session, generation: bound.generation, identity: bound.identity, consumed: false, startedAt, startedMono,
        closed: false, lastWall: startedAt, lastMono: startedMono});
    }
    return Object.freeze({ok: true, code: 'released', message: '', receipt});
  }

  function undoState(receipt) {
    if (employee || !receipt || typeof receipt !== 'object') return null;
    const bound = receipts.get(receipt);
    if (!bound || bound.consumed || receipt.kind !== 'quick_release_v1') return null;
    const state = observe();
    if (remaining(bound) <= 0 || !quickCapable() || !online() || win?.RestoSupabaseReady !== true) return null;
    if (!sameBinding(state, bound) || state.snapshot.fresh !== true || proofMissing(state)) return null;
    if (receipt.tenant !== state.ctx.tenant || receipt.actor !== state.ctx.actor) return null;
    if (bound$ && (!bound.authSession || binding()?.session !== bound.authSession || binding()?.user !== bound.authUser)) return null;
    // Action encore d'actualité : dossier libéré à la version EXACTE renvoyée par le serveur,
    // mêmes UUID de tables, et aucune de ces tables visiblement réoccupée.
    const row = rowOf(state.snapshot, receipt.reservationId);
    if (row?.status !== 'released' || row.editVersion !== receipt.releaseVersion || !sameOrdered(row.tableIds, receipt.tableIds)) return null;
    const occupied = (state.snapshot.reservations ?? []).some(other => other.id !== receipt.reservationId && other.status === 'seated' &&
      ((Array.isArray(other.tableIds) && other.tableIds.some(id => receipt.tableIds.includes(id))) ||
       (Array.isArray(other.tables) && other.tables.some(n => receipt.tables.includes(n)))));
    if (occupied) return null;
    return bound;
  }
  const undoAvailable = receipt => undoState(receipt) !== null;
  /**
   * Temps restant de la fenêtre d'annulation, mesuré depuis la DEMANDE sur deux horloges : murale
   * et monotone. Une horloge qui recule ou avance ferme la fenêtre : jamais d'allongement.
   */
  function remaining(bound) {
    // B1R2 : fermeture IRRÉVERSIBLE (verrou) sur recul de l'une ou l'autre horloge, ou à l'échéance.
    if (bound.closed) return 0;
    const w = now(), m = monotonic();
    const close = () => { bound.closed = true; return 0; };
    if (!(w >= bound.lastWall)) return close();
    if (Number.isFinite(bound.startedMono) && !(m >= bound.lastMono)) return close();
    bound.lastWall = w;
    if (Number.isFinite(bound.startedMono)) bound.lastMono = m;
    let left = UNDO_UI_MS - (w - bound.startedAt);
    if (Number.isFinite(bound.startedMono)) left = Math.min(left, UNDO_UI_MS - (m - bound.startedMono));
    return left > 0 ? left : close();
  }
  /** Affichage : temps restant (0 si le reçu n'est pas ou plus éligible). */
  const undoRemainingMs = receipt => { const b = undoState(receipt); return b ? remaining(b) : 0; };

  async function undo(receipt) {
    const bound = undoState(receipt);
    if (!bound) { const st = observe(); return fail(proofMissing(st) ? 'resync' : 'expired'); }
    bound.consumed = true;
    try {
      await commitQuick({reservationId: receipt.reservationId, version: receipt.releaseVersion,
        tableIds: [...receipt.tableIds], undo: true}, {session: bound.authSession, user: bound.authUser, hostCtx: bound.hostCtx, epoch: bound.hostEpoch, tenant: receipt.tenant});
    } catch (error) {
      if (notSent(error)) { bound.consumed = false; return fail('session'); }
      return definiteRefusal(error) ? fail('server', error?.message || MESSAGES.expired) : uncertain('unknown', bound.identity);
    }
    if (!stillBound(bound)) return uncertain('acknowledged', bound.identity);
    return Object.freeze({ok: true, code: 'undone', message: 'Libération annulée.', receipt: null});
  }

  /** Déconnexion, fermeture, remontage ou changement de contexte signalé par l'hôte : irréversible. */
  function invalidate() { generation++; genStartedMono = monotonic(); }

  /** Affichage : vrai tant qu'un résultat incertain attend une preuve de resynchronisation. */
  const awaitingSync = () => proofMissing(observe());
  /** Affichage : ligne en attente de projection après une écriture connue ou incertaine. */
  const settlingRow = id => stillSettling(observe(), id);
  /** B2R1 : vrai seulement tant que la réponse du serveur n'est pas connue (aucun ACK). */
  const inflight = id => inflightRow(observe(), id);

  // B3b : `atomicOnly` permet à l'hôte de vérifier que le contrôleur chargé applique bien requireAtomic
  // (un module plus ancien resté en cache n'a pas ce champ ⇒ l'hôte refuse de monter).
  /** B3bR2 : mode lié sans session prouvable, ou hôte sans commit lié alors que le serveur est versionné. */
  const sessionBlocked = () => bound$ && (!binding() || (win?.RestoServiceCapabilities?.quick_release === 1 && !quickCapable()));
  /** B3bR3 : raison distincte pour l'affichage — 'session' (session non prouvable) ou 'bridge' (raccord hôte absent). */
  const blockReason = () => !bound$ ? null : !binding() ? 'session' : win?.RestoServiceCapabilities?.quick_release === 1 && !quickCapable() ? 'bridge' : null;
  return Object.freeze({sessionBlocked, blockReason, availability, open, cancel, confirm, undoAvailable, undoRemainingMs, undo, invalidate, awaitingSync, settlingRow, inflight,
    messages: MESSAGES, atomicOnly: requireAtomic === true, sessionBound: bound$});
}
