import { DEV_RECOVERY_ORIGINS, RECOVERY_ENDPOINT, RECOVERY_PATH, validPassword } from './contract.mjs';

export function recoveryClient({ location, history, fetcher = fetch }) {
  const origin = DEV_RECOVERY_ORIGINS.includes(location.origin);
  const callback = origin && location.pathname===RECOVERY_PATH;
  let proof = null;
  let grant = null;
  let busy = false;
  const cleanCallback = () => callback && location.pathname===RECOVERY_PATH && !location.search && !location.hash;
  if (callback) {
    proof = !location.search && /^#recover=([a-zA-Z0-9_-]{43})$/.exec(location.hash)?.[1];
    // Run before assets that can initiate requests. Capture only the broker's
    // canonical callback, never a user session, implicit grant or PKCE marker.
    if (location.search || location.hash) history.replaceState(null,'',RECOVERY_PATH);
  }

  async function send(operation,payload) {
    if (!origin) return {state:'invalid'};
    if (busy) return {state:'busy'};
    busy = true;
    try {
      const response = await fetcher(RECOVERY_ENDPOINT,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation,...payload}),
        credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)
      });
      const value = await response.json();
      if (!value || typeof value.state!=='string') return {state:'uncertain'};
      return response.ok || value.state==='invalid' ? value : {state:'uncertain'};
    } catch { return {state:'uncertain'}; }
    finally { busy = false; }
  }

  return Object.freeze({
    hasLink: Boolean(proof),
    async request(email) {
      const result = await send('request',{email});
      return result.state==='busy' ? result : {state:'requested'};
    },
    async open() {
      if (busy) return {state:'busy'};
      if (!proof || !cleanCallback()) return {state:'invalid'};
      const current = proof;
      proof = null;
      const value = await send('open',{proof:current});
      if (cleanCallback() && value.state==='ready' && /^[a-zA-Z0-9_-]{43}$/.test(value.grant)) {
        grant = value.grant;
        return {state:'ready'};
      }
      return {state:value.state==='uncertain' ? 'uncertain' : 'invalid'};
    },
    async finish(password,confirmation) {
      if (busy) return {state:'busy'};
      if (!grant || !cleanCallback()) return {state:'invalid'};
      if (!validPassword(password,confirmation)) return {state:'password'};
      const current = grant;
      grant = null;
      const value = await send('finish',{grant:current,password,confirmation});
      return {state:value.state==='changed' ? 'changed' : value.state==='invalid' ? 'invalid' : 'uncertain'};
    },
    async cancel() {
      if (busy) return {state:'busy'};
      proof = null;
      const current = grant;
      grant = null;
      return current ? send('cancel',{grant:current}) : {state:'invalid'};
    }
  });
}
