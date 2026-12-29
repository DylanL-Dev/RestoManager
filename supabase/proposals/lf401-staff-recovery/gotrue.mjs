import { DEV_AUTH_ORIGIN } from '../../../ui/staff-recovery/contract.mjs';

// Privileged Auth adapter. Its second allowed binding is only for the loopback fixture.
export function recoveryAuth({ base, adminKey, publishableKey, fetcher = fetch }) {
  if (base!==DEV_AUTH_ORIGIN+'/auth/v1' && !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(base)) {
    throw Error('unapproved Auth binding');
  }
  const anonymousAccess = { apikey:publishableKey, 'Content-Type':'application/json' };

  async function call(path, { method = 'POST', payload, authority, admin = false } = {}) {
    const headers = admin ? { ...anonymousAccess, apikey:adminKey } : { ...anonymousAccess };
    if (authority) headers.Authorization = 'Bearer ' + authority;
    try {
      const response = await fetcher(base+path,{
        method, headers, body:payload === undefined ? undefined : JSON.stringify(payload),
        redirect:'error', cache:'no-store', signal:AbortSignal.timeout(4000)
      });
      if (!response.ok) return null;
      return response.status === 204 ? true : await response.json();
    } catch { return null; }
  }

  return {
    async issue(email, redirectTo, id) {
      const link = await call('/admin/generate_link',{
        admin:true, authority:adminKey, payload:{ type:'recovery', email, redirect_to:redirectTo }
      });
      return link?.id===id && link?.verification_type==='recovery' &&
        typeof link.hashed_token==='string' && link.hashed_token.length<=256 ? link.hashed_token : null;
    },
    async exchange(hash) {
      const result = await call('/verify',{ payload:{type:'recovery',token_hash:hash} });
      return typeof result?.access_token==='string' && result.access_token ? result.access_token : null;
    },
    user(access) { return call('/user',{method:'GET',authority:access}); },
    password(access,password) { return call('/user',{method:'PUT',authority:access,payload:{password}}); },
    async revoke(access,scope) {
      return await call('/logout?scope='+scope,{authority:access})!==null;
    }
  };
}
