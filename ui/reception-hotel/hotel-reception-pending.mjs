// LF366 Hôtel — opérations dont la réponse n'est pas revenue. Survit à un rechargement et à une
// nouvelle association. Contenu : des clés aléatoires et un repère opaque d'établissement. Ni preuve,
// ni PIN, ni salarié, ni donnée client : seul le serveur sait à quoi une clé correspond.
const SLOT = 'lf366-hotel-pending-v1';
const KEY = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, SCOPE = /^[a-f0-9]{64}$/;

export function createPendingOperations(storage) {
  function all() {
    const list = JSON.parse(storage.getItem(SLOT) ?? '[]');
    if (!Array.isArray(list)) throw new Error('Journal illisible.');
    return list.filter(entry => KEY.test(entry?.key) && SCOPE.test(entry?.scope)).map(({ key, scope }) => ({ key, scope }));
  }
  const save = list => (list.length ? storage.setItem(SLOT, JSON.stringify(list)) : storage.removeItem(SLOT));
  return {
    all,
    /** Lève une erreur si la trace ne peut pas être gardée : l'appelant n'envoie alors rien. */
    add(key, scope) {
      save([...all(), { key, scope }]);
      if (!all().some(entry => entry.key === key)) throw new Error('Journal indisponible.');
    },
    /** Un échec ici laisse une clé de trop, revérifiée plus tard : l'issue connue reste valable. */
    remove(key) { try { save(all().filter(entry => entry.key !== key)); } catch { /* revérifiée plus tard */ } },
  };
}
