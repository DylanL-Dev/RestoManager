// LF366 Hôtel. This module is only imported by an explicitly configured Hotel host.
const endpoint = 'https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-hotel-reception';
const opaque = /^[a-f0-9]{64}$/;
const employeeId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const deskActions = new Set(['context','reservations','notifications']);
const bookingActions = new Set(['context','reservations','availability','create','edit','cancel','ticket','settle']);
const denied = () => ({ ok:false });

// `device` (hotel-post-device.mjs) : association par clé d'appareil. Demandée, elle ne se rabat jamais sur `pair` :
// un serveur ou un navigateur qui ne la propose pas donne un refus nommé, avant que le code ne serve.
// Sans `device`, l'association reste en mémoire comme dans #447.
export function createHotelPinStation({ fetcher = globalThis.fetch, now = Date.now, device = null } = {}) {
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
  // Réponse avec son statut : 400 ou 404 signifie que ce serveur ne connaît pas encore l'opération.
  async function ask(operation, values) {
    try {
      const response = await send(operation, values);
      if ([400,404].includes(response.status)) return { ok:false, state:'absent' };
      if (response.status === 403) return { ok:false, state:'refused' };
      const data = response.ok ? await response.json() : null;
      return data?.ok === true ? data : { ok:false, state:'unavailable' };
    } catch { return { ok:false, state:'unavailable' }; }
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
        const keys = device ? await device.create().catch(() => null) : null;
        if (device && !keys) return { ok:false, state:'unsupported' };
        const result = keys ? await ask('pair-device', { code:code.trim(), key:keys.publicKey }) : await request('pair', { code:code.trim() });
        if (!result.ok) return device ? { ok:false, state:result.state } : denied();
        if (!opaque.test(result.credential) || generation !== attempt) return denied();
        post = result.credential;
        if (!device) return { ok:true };
        let durable = false;
        if (employeeId.test(result.id ?? '')) {
          try { await device.save(result.id, keys.privateKey); durable = true; } catch { /* navigation privée, stockage plein */ }
        }
        return { ok:true, durable };
      } catch { return denied(); } finally { busy = false; }
    },
    // Reprise après rechargement : preuve neuve contre signature de l'appareil. Aucune session n'est rouverte.
    async restore() {
      if (busy || post || !device) return { ok:false, state:'none' };
      busy = true;
      const attempt = generation;
      try {
        let saved;
        try { saved = await device.load(); } catch { return { ok:false, state:'unsupported' }; } // stockage du navigateur bloqué
        if (!saved) return { ok:false, state:'none' };
        const trial = await ask('challenge', {});
        if (!trial.ok || typeof trial.challenge !== 'string') return { ok:false, state:trial.state ?? 'unavailable' };
        const result = await ask('resume', { id:saved.id, challenge:trial.challenge, signature:await device.sign(saved, trial.challenge) });
        if (!result.ok) return result;
        if (!opaque.test(result.credential) || generation !== attempt) return { ok:false, state:'unavailable' };
        post = result.credential;
        return { ok:true };
      } catch { return { ok:false, state:'unavailable' }; } finally { busy = false; }
    },
    // Noms autorisés sur ce poste seulement. `absent` : le serveur ne propose pas encore la liste.
    async roster() {
      if (!post) return { ok:false, state:'none' };
      const result = await ask('roster', { post });
      if (!result.ok) return result;
      const valid = Array.isArray(result.profiles) && result.profiles.length <= 50 && result.profiles.every(p =>
        employeeId.test(p?.id ?? '') && typeof p.label === 'string' && p.label.length >= 1 && p.label.length <= 80);
      return valid ? { ok:true, post:String(result.post ?? ''), profiles:result.profiles.map(({ id, label }) => ({ id, label })) }
        : { ok:false, state:'unavailable' };
    },
    // Oublie la preuve en mémoire, sans toucher à la clé de l'appareil. Impossible avec une session ouverte.
    release() { if (busy || token) return false; post = null; return true; },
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
