// LF366 Hôtel. This module is only imported by an explicitly configured Hotel host.
const endpoint = 'https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-hotel-reception';
const opaque = /^[a-f0-9]{64}$/;
const employeeId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const deskActions = new Set(['context','reservations','notifications']);
const bookingActions = new Set(['context','reservations','availability','create','edit','cancel','ticket','settle']);
const denied = () => ({ ok:false });

export function createHotelPinStation({ fetcher = globalThis.fetch, now = Date.now } = {}) {
  let post = null, token = null, identity = null, busy = false;
  let generation = 0;
  const send = (operation, values) => fetcher(endpoint, {
    method:'POST', credentials:'omit', cache:'no-store', redirect:'error',
    headers:{ 'Content-Type':'application/json' }, signal:AbortSignal.timeout(6500),
    body:JSON.stringify({ operation, ...values }),
  });
  async function request(operation, values) {
    const response = await send(operation, values);
    if (!response.ok) return denied();
    const data = await response.json();
    return data?.ok === true ? data : denied();
  }
  function publicIdentity(snapshot, employee = identity?.id) {
    const expires = Date.parse(snapshot?.expiresAt);
    const allowed = snapshot?.ok && snapshot.scope === 'hotel_reception' &&
      snapshot.employee?.id === employee && typeof snapshot.employee.label === 'string' &&
      snapshot.employee.label.length >= 1 && snapshot.employee.label.length <= 80 &&
      snapshot.rights?.session === true && ['booking','placement','tables','install','release','admin','rank','notifications']
        .every(key => snapshot.rights[key] === false) && expires > now();
    return allowed ? Object.freeze({ id:employee, displayName:snapshot.employee.label, expiresAt:snapshot.expiresAt }) : null;
  }
  async function closeProof(pairedPost, proof) {
    try { return (await request('close', { post:pairedPost, token:proof })).ok; } catch { return false; }
  }
  return Object.freeze({
    get paired() { return Boolean(post); },
    get identity() { return identity && Date.parse(identity.expiresAt) > now() ? identity : null; },
    async pair(code) {
      if (busy || post || typeof code !== 'string' || !opaque.test(code.trim())) return denied();
      busy = true;
      const attempt = generation;
      try {
        const result = await request('pair', { code:code.trim() });
        if (!result.ok || !opaque.test(result.credential) || generation !== attempt) return denied();
        post = result.credential;
        return { ok:true };
      } catch { return denied(); } finally { busy = false; }
    },
    async open(employee, pin) {
      if (busy || !post || token || !employeeId.test(employee ?? '') || !/^\d{4}$/.test(pin ?? '')) return denied();
      busy = true;
      const attempt = generation, pairedPost = post;
      try {
        const result = await request('open', { post:pairedPost, employee, pin });
        if (!result.ok || !opaque.test(result.token)) return denied();
        // Keep an unverified token private until the paired session has been checked.
        token = result.token;
        if (attempt === generation) {
          const snapshot = await request('session', { post:pairedPost, token });
          if (attempt === generation) identity = publicIdentity(snapshot, employee);
        }
        if (!identity) {
          if (await closeProof(pairedPost, result.token)) token = null;
          return denied();
        }
        return { ok:true, profile:identity };
      } catch {
        if (token && await closeProof(pairedPost, token)) token = null;
        return denied();
      } finally { busy = false; }
    },
    async check() {
      if (busy) return null;
      if (!identity || !token || !post) return null;
      const attempt = generation;
      try {
        const snapshot = await request('session', { post, token });
        if (attempt === generation) identity = publicIdentity(snapshot);
      } catch { if (attempt === generation) identity = null; }
      return identity;
    },
    async deskRead(action) {
      if (!deskActions.has(action) || !identity || !post || !token || Date.parse(identity.expiresAt) <= now()) return denied();
      const attempt = generation;
      let result;
      try { result = await request('desk', { post, token, action }); } catch { return denied(); }
      // A response from an earlier session cannot repopulate the desk after a lock.
      return attempt === generation && identity && result.ok ? { ok:true, data:result.data } : denied();
    },
    // Réservations au PIN. `status` distingue un refus (4xx) d'une issue inconnue (0 ou 5xx) : dans ce
    // second cas l'écriture a pu aboutir, l'appelant interroge le serveur avec la même clé.
    async booking(action, input = {}, key = null) {
      if (!bookingActions.has(action) || !identity || !post || !token || Date.parse(identity.expiresAt) <= now()) return { ok:false, status:403 };
      const attempt = generation;
      let status = 0, body = null;
      try {
        const response = await send('booking', { post, token, action, key, input });
        status = response.status;
        body = await response.json();
      } catch { status = 0; }
      // Verrouillé pendant l'envoi : rien n'est rendu à l'écran, et l'issue reste à vérifier.
      if (attempt !== generation || !identity) return { ok:false, status:0 };
      return status === 200 && body?.ok === true ? { ok:true, data:body.data } : { ok:false, status:status === 200 ? 0 : status };
    },
    async close() {
      ++generation;
      identity = null;
      if (busy) return false;
      if (!token) return true;
      busy = true;
      try {
        const closed = await closeProof(post, token);
        if (closed) token = null;
        return closed;
      } finally { busy = false; }
    },
  });
}
