// LF366 Hôtel — opérations dont la réponse n'est pas revenue. Survit à un rechargement et à une
// nouvelle association. Une entrée par clé : deux onglets n'écrasent jamais la trace l'un de l'autre.
// Contenu : une clé aléatoire et un repère opaque du profil. Ni preuve, ni PIN, ni donnée client.
const SLOT = 'lf366-hotel-pending-v1:';
const KEY = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, SCOPE = /^[a-f0-9]{64}$/;

export function createPendingOperations(storage) {
  return {
    all() {
      if (!Number.isInteger(storage.length)) throw new Error('Journal illisible.');
      return Array.from({ length: storage.length }, (_, index) => storage.key(index))
        .filter(name => name?.startsWith(SLOT)).map(name => ({ key: name.slice(SLOT.length), scope: storage.getItem(name) }))
        .filter(entry => KEY.test(entry.key) && SCOPE.test(entry.scope ?? ''));
    },
    /** Lève une erreur si la trace ne peut pas être gardée : l'appelant n'envoie alors rien. */
    add(key, scope) {
      if (!KEY.test(key ?? '') || !SCOPE.test(scope ?? '')) throw new Error('Clé refusée.');
      storage.setItem(SLOT + key, scope);
      if (storage.getItem(SLOT + key) !== scope) throw new Error('Journal indisponible.');
    },
    /** Un échec ici laisse une clé de trop, revérifiée plus tard : l'issue connue reste valable. */
    remove(key) { try { storage.removeItem(SLOT + key); } catch { /* revérifiée plus tard */ } },
  };
}
