// LF366 Hôtel — opérations dont la réponse n'est pas revenue. Survit à un rechargement et à une
// nouvelle association. Une entrée par clé : deux onglets n'écrasent jamais la trace l'un de l'autre.
// Contenu : une clé aléatoire, un repère opaque du profil et, si le serveur n'a plus de preuve, la mention
// « unknown ». Elle ne part qu'après un contrôle humain. Ni preuve, ni PIN, ni donnée client.
const SLOT = 'lf366-hotel-pending-v1:', UNKNOWN = ':unknown';
const KEY = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, SCOPE = /^[a-f0-9]{64}$/;

export function createPendingOperations(storage) {
  function put(key, value) {
    storage.setItem(SLOT + key, value);
    if (storage.getItem(SLOT + key) !== value) throw new Error('Journal indisponible.');
  }
  function scan() {
    if (!Number.isInteger(storage.length)) throw new Error('Journal illisible.');
    const names = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    const entries = names.filter(name => name?.startsWith(SLOT)).map(name => {
        const value = storage.getItem(name) ?? '', unknown = value.endsWith(UNKNOWN);
        return { key: name.slice(SLOT.length), scope: unknown ? value.slice(0, -UNKNOWN.length) : value, unknown };
      }).filter(entry => KEY.test(entry.key) && SCOPE.test(entry.scope));
    return { entries, seen: JSON.stringify([names, entries]) }; // tous les noms : un retrait étranger décale aussi
  }
  return {
    /**
     * Un autre profil peut ajouter ou retirer ses traces pendant l'énumération et décaler les positions :
     * une entrée serait sautée. Seules deux lectures identiques de suite font foi ; sinon, erreur.
     */
    all() {
      let previous;
      for (let turn = 0; turn < 6; turn++) {
        const { entries, seen } = scan();
        if (seen === previous) return entries;
        previous = seen;
      }
      throw new Error('Journal instable.');
    },
    /** Lève une erreur si la trace ne peut pas être gardée : l'appelant n'envoie alors rien. */
    add(key, scope) {
      if (!KEY.test(key ?? '') || !SCOPE.test(scope ?? '')) throw new Error('Clé refusée.');
      put(key, scope);
    },
    /** Issue définitivement sans preuve : la trace reste, jusqu'à l'acquittement de ce même profil. */
    hold(key, scope) { put(key, scope + UNKNOWN); },
    /** Un échec ici laisse une clé de trop, revérifiée plus tard : l'issue connue reste valable. */
    remove(key) { try { storage.removeItem(SLOT + key); } catch { /* revérifiée plus tard */ } },
  };
}
