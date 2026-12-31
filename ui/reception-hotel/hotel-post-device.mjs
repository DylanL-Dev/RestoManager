// LF366 — clé de l'appareil du poste Réception. Privée, non exportable, gardée par le navigateur (IndexedDB).
// Ni preuve de poste, ni jeton, ni PIN n'est écrit ici : la clé sert seulement à demander une preuve neuve.
const NAME = 'livefloor-hotel-post', STORE = 'post', KEY = 'current', PROBE = 'probe';
const curve = { name:'ECDSA', namedCurve:'P-256' };
const hex = buffer => Array.from(new Uint8Array(buffer),n => n.toString(16).padStart(2,'0')).join('');

export function createHotelPostDevice({ idb = globalThis.indexedDB, subtle = globalThis.crypto?.subtle, origin = globalThis.location?.origin, storage = globalThis.navigator?.storage } = {}) {
  const run = (mode, work) => new Promise((resolve, reject) => {
    const opening = idb.open(NAME,1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result, tx = db.transaction(STORE,mode), request = work(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
  return Object.freeze({
    /** Échoue avant l'envoi du code si ce navigateur ne sait pas créer ou garder la clé. L'association en place reste intacte. */
    async create() {
      const pair = await subtle.generateKey(curve,false,['sign','verify']);
      await run('readwrite',store => store.put(pair.privateKey,PROBE));
      await run('readwrite',store => store.delete(PROBE));
      return { privateKey:pair.privateKey, publicKey:hex(await subtle.exportKey('raw',pair.publicKey)) };
    },
    async save(id, privateKey) {
      await run('readwrite',store => store.put({ id, privateKey },KEY));
      try { await storage?.persist?.(); } catch { /* le navigateur garde sa politique */ }
    },
    async load() { return await run('readonly',store => store.get(KEY)) ?? null; },
    forget:() => run('readwrite',store => store.delete(KEY)),
    async sign(saved, challenge) {
      const message = `lf366-hotel-resume-v1\n${origin}\n${saved.id.toLowerCase()}\n${challenge}`;
      return hex(await subtle.sign({ name:'ECDSA', hash:'SHA-256' },saved.privateKey,new TextEncoder().encode(message)));
    },
  });
}
