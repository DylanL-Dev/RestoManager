// RM-ADD-CLIENT-UX — point d'entrée chargé par v3-connected.html.
//
// Drapeau : <meta name="restomanager-add-client" content="off">. Tant qu'il ne vaut pas « on » sur le
// canal DEV, ce fichier ne charge rien d'autre et ne pose aucun écouteur : l'ancien formulaire reste
// seul en place. Aucune activation par l'URL ni par le stockage ; `?ajout=historique` rend l'ancien écran.
export const RM_ADD_CLIENT_DEFAULT = false;
const LEGACY = 'historique';

/** Actif seulement sur décision explicite : drapeau de la page, ou `approved` en test. */
export function addClientEnabled(source, { approved = false } = {}) {
  if (RM_ADD_CLIENT_DEFAULT !== true && approved !== true) return false;
  try { if (new URL(source.location?.href ?? '').searchParams.get('ajout') === LEGACY) return false; } catch { /* sans URL : drapeau seul */ }
  return true;
}
const meta = (doc, name) => doc?.querySelector?.(`meta[name="${name}"]`)?.content;
export const approvedByPage = doc => meta(doc, 'restomanager-channel') === 'dev' && meta(doc, 'restomanager-add-client') === 'on';

// ── Confirmations dont l'issue n'est pas connue ─────────────────────────────────────────────────────────
export const PENDING_KEY = 'restomanager_pending_booking_v1'; // entrée de booking-draft.js, sans propriétaire
const ORPHAN_KEY = PENDING_KEY + ':sans-compte', SEEN_KEY = ORPHAN_KEY + ':vu:', TRACE_KEY = PENDING_KEY + ':trace:';
export const ORPHAN_NOTICE = 'Une confirmation précédente n’a pas pu être vérifiée. Contrôlez la liste des réservations avant d’en ajouter une.';
export const LOST_NOTICE = 'Une confirmation était en cours dans un onglet fermé ou effacé. Son résultat n’est pas connu ici. Contrôlez la liste des réservations avant de réessayer.';
export const UNPROTECTED_NOTICE = 'La réservation n’a pas été envoyée : ce navigateur ne peut pas sécuriser sa confirmation. Contrôlez la liste des réservations, vérifiez que le stockage de ce site est autorisé, puis réessayez.';

export const accountScope = source => {
  const c = source.RestoNotificationContext;
  return c?.role === 'fb_admin' && !source.RestoReception && c.restaurantId && c.userId ? JSON.stringify([c.restaurantId, c.userId]) : null;
};
const storage = (source, name) => { try { return source[name] ?? null; } catch { return null; } };
const keysOf = store => { try { return Array.from({ length: store?.length ?? 0 }, (_, i) => store.key(i)).filter(Boolean); } catch { return []; } };

/**
 * Évalué avant v3-supabase-booking.js : une confirmation laissée sans propriétaire ne doit pas être vérifiée
 * par le compte qui arrive. Elle est déplacée, relue, puis seulement retirée de sa place d'origine.
 * Si le stockage refuse le déplacement, l'original reste intact mais devient illisible dans cette page pour
 * booking-draft.js, qui démarre donc sans elle ; rien ne peut alors être maintenu ni confirmé (`inPlace`).
 */
export function quarantine(source) {
  const store = storage(source, 'sessionStorage'), get = store?.getItem;
  const read = key => { try { return get.call(store, key); } catch { return null; } };
  let held = store ? read(PENDING_KEY) : null, seen = false;
  function aside() {
    if (held === null || read(PENDING_KEY) !== held) { held = null; return true; }
    try {
      const old = read(ORPHAN_KEY), kept = !old ? held : old.split('\n').includes(held) ? old : old + '\n' + held; // jamais d'écrasement
      if (kept !== old) store.setItem(ORPHAN_KEY, kept);
      if (read(ORPHAN_KEY) !== kept) return false;
      store.removeItem(PENDING_KEY);
    } catch { return false; }
    if (read(PENDING_KEY) !== null) return false;
    held = null; return true;
  }
  if (!aside()) {
    const target = source.Storage?.prototype?.isPrototypeOf?.(store) ? source.Storage.prototype : store;
    target.getItem = function getItem(key) { const value = get.call(this, key); return this === store && key === PENDING_KEY && value !== null && value === held ? null : value; };
  }
  return Object.freeze({
    aside, get inPlace() { return held !== null; },
    owns: key => [held, read(ORPHAN_KEY)].some(text => text?.includes(JSON.stringify(key))),
    /** À signaler à ce compte. L'original n'est jamais effacé : chaque compte de l'onglet est averti une fois. */
    pending: scope => { const text = [read(ORPHAN_KEY), held].filter(Boolean).join('\n'); return text !== '' && !seen && !(scope && read(SEEN_KEY + scope) === text); },
    acknowledge(scope) { aside(); seen = true; try { if (scope && held === null) store.setItem(SEEN_KEY + scope, read(ORPHAN_KEY)); } catch { /* redemandé à la prochaine page */ } },
  });
}

/** Trace durable d'une confirmation envoyée : compte et clé opaque, aucune donnée client. Elle sert à demander un contrôle, jamais à rejouer. */
export const traces = source => {
  const store = storage(source, 'localStorage');
  return Object.freeze({
    /** true seulement si la trace a été relue : sans elle, un onglet fermé ne laisserait rien à contrôler. */
    add(scope, key) { try { const name = TRACE_KEY + scope + ':' + key; store.setItem(name, '1'); return store.getItem(name) === '1'; } catch { return false; } },
    drop(scope, key) { try { store?.removeItem(TRACE_KEY + scope + ':' + key); } catch { /* contrôle demandé une fois de trop */ } },
    list: scope => { const prefix = TRACE_KEY + scope + ':'; return keysOf(store).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)); },
  });
};
const ownReceipts = (source, scope) => keysOf(storage(source, 'sessionStorage')).some(key => key.startsWith(PENDING_KEY + ':' + scope + ':'));
/** Sans la garde, une confirmation n'est permise que si le stockage de l'onglet garde vraiment ce qu'on y écrit. */
export function storageHolds(source) {
  const store = storage(source, 'sessionStorage'), key = PENDING_KEY + ':essai', value = 'x'.repeat(256);
  try { store.setItem(key, value); const ok = store.getItem(key) === value; store.removeItem(key); return ok; } catch { return false; }
}

function start(source) {
  const warn = text => Promise.resolve(source.RestoDialog?.alert(text, { title: 'Réservation à vérifier' }));
  const onForm = run => source.addEventListener('restomanager:screen', event => { if (event.detail === 'reservationForm') run(); });
  if (!approvedByPage(source.document)) {
    // OFF : rien n'est chargé ni modifié. Seul un reste d'une activation précédente est signalé, sans rien envoyer.
    if (![...keysOf(storage(source, 'sessionStorage')), ...keysOf(storage(source, 'localStorage'))].some(key => key.startsWith(PENDING_KEY + ':'))) return;
    let told = false;
    onForm(() => {
      const scope = accountScope(source), trace = traces(source), lost = scope ? trace.list(scope) : [];
      let orphan = null; try { orphan = source.sessionStorage.getItem(ORPHAN_KEY); if (orphan === source.sessionStorage.getItem(SEEN_KEY + scope)) orphan = null; } catch { /* stockage refusé */ }
      if (told || !scope || !(lost.length || orphan || ownReceipts(source, scope))) return;
      told = true; void warn(ORPHAN_NOTICE).then(() => lost.forEach(key => trace.drop(scope, key)));
    });
    return;
  }
  const orphan = quarantine(source), screen = addClientEnabled(source, { approved: true }); // `?ajout=historique` : protections sans le nouvel écran
  // Aucune confirmation par l'ancien formulaire tant que la garde n'est pas posée.
  let refusal = () => 'La vérification du compte est en cours. Réessayez dans un instant.';
  source.document.addEventListener('submit', event => {
    const why = event.target?.id === 'bookingForm' ? refusal() : '';
    if (why) { event.preventDefault(); event.stopImmediatePropagation(); void warn(why); }
  }, true);
  import('./add-client-connect.mjs?v=rmac3')
    // TableStore est une constante lexicale de la page, absente de window.
    .then(m => m.connectAddClient(source, { plan: () => TableStore.get(), orphan, screenEnabled: screen, onGuard: () => { refusal = () => ''; } }))
    .then(controller => { source.RestoAddClient = controller; const wait = refusal; refusal = () => (accountScope(source) && !controller.guard ? wait() : ''); })
    .catch(error => { // l'ancien formulaire n'a pas été touché
      source.RestoErrors?.diagnostic('add-client-entry', error);
      if (source.RestoAddClientGuarded) return; // la garde est posée : elle suffit
      // Sans la garde, la clé n'est pas connue avant l'envoi : une trace anonyme la remplace jusqu'à la fin de l'enregistrement.
      const trace = traces(source); let count = 0;
      refusal = () => {
        const owner = accountScope(source), id = 'sans-garde-' + Date.now() + '-' + ++count;
        if ((orphan.aside(), orphan.inPlace) || !storageHolds(source) || (owner && !trace.add(owner, id))) return UNPROTECTED_NOTICE;
        if (owner) { const wait = source.setInterval(() => { if (source.RestoBookingDraft?.checking?.() === false) { source.clearInterval(wait); trace.drop(owner, id); } }, 500); }
        return '';
      };
      const scope = accountScope(source);
      if (orphan.pending(scope) || (scope && (ownReceipts(source, scope) || traces(source).list(scope).length))) void warn(ORPHAN_NOTICE);
    });
}
if (typeof window === 'object') start(window);
