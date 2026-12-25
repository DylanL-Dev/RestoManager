// Both manager origins point to the same DEV application. The station must
// remain independent of either manager address.
const DEV_MANAGER_ALIAS = 'https://dev.livefloor.fr';
const keyPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const management = new Set(['list','enroll','rotate-post','revoke-post','create-profile','rename-profile','reset-pin','revoke-profile','assign-rank',
  'set-role','unlock-profile']);
const actions = new Set(['accompany','install','release','cancel-claim']);
const requiresId = new Set(['rotate-post','revoke-post','rename-profile','reset-pin','revoke-profile','assign-rank','set-role','unlock-profile']);
// Rôle d'un profil employé : Serveur (son rang) ou Accueil Restaurant (tout l'établissement).
const requiresRole = new Set(['create-profile','set-role']);
const roles = new Set(['server','host']);
const requiresName = new Set(['enroll','create-profile','rename-profile']);
const requiresPin = new Set(['create-profile','reset-pin']);
const encoder = new TextEncoder();
const encode = value => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2,'0')).join('');

export function employeeConfig(env, devProject) {
  function origin(name) {
    const value = env(name);
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.origin === value && !url.hostname.endsWith('.github.io') ? value : null;
    } catch { return null; }
  }
  const managerOrigin = origin('RM_EMPLOYEE_MANAGER_ORIGIN');
  const stationOrigin = origin('RM_EMPLOYEE_STATION_ORIGIN');
  const pepper = env('RM_EMPLOYEE_PIN_PEPPER');
  const project = 'https://' + devProject + '.supabase.co';
  if (env('RM_EMPLOYEE_GATEWAY') !== 'protected-dev' || env('SUPABASE_URL') !== project ||
      managerOrigin !== 'https://restomanager-v3-supabase-integration.onrender.com' || !stationOrigin ||
      (managerOrigin === stationOrigin || stationOrigin === DEV_MANAGER_ALIAS) || !keyPattern.test(pepper ?? '')) return null;
  return {managerOrigin,managerOrigins:Object.freeze([managerOrigin,DEV_MANAGER_ALIAS]),stationOrigin,pepper,project};
}

async function parseBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value,{stream:true});
    }
    const result = JSON.parse(body + decoder.decode());
    return result && typeof result === 'object' && !Array.isArray(result) ? result : null;
  } catch { return null; }
}

export function employeeHandler({config, managerId, database}) {
  const denied = {ok:false,code:'denied'};
  let pepperKey;
  async function pinProof(data) {
    if (!/^[0-9]{4}$/.test(data.pin ?? '') || typeof data.pin !== 'string') return null;
    try {
      pepperKey ??= crypto.subtle.importKey('raw',Uint8Array.from(config.pepper.match(/../g),v=>parseInt(v,16)),
        {name:'HMAC',hash:'SHA-256'},false,['sign']);
      return encode(await crypto.subtle.sign('HMAC',await pepperKey,encoder.encode(data.pin)));
    } finally { delete data.pin; }
  }
  const digest = async value => encode(await crypto.subtle.digest('SHA-256',encoder.encode(value)));

  return async request => {
    const origin = request.headers.get('Origin');
    const manager = config && (origin === config.managerOrigin || config.managerOrigins?.includes(origin));
    const station = config && origin === config.stationOrigin;
    const headers = {
      'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin',
      'X-Content-Type-Options':'nosniff'
    };
    const respond = (status,result) => new Response(result === null ? null : JSON.stringify(result),{status,headers});
    if (!manager && !station) return respond(404,denied);
    headers['Access-Control-Allow-Origin'] = origin;
    if (request.method === 'OPTIONS') {
      headers['Access-Control-Allow-Methods'] = 'POST';
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, X-Region';
      return respond(204,null);
    }
    if (request.method !== 'POST' || request.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
        new URL(request.url).search) return respond(400,denied);
    const data = await parseBody(request);
    if (!data) return respond(400,denied);
    try {
      if (manager) {
        if (!management.has(data.operation) || (requiresId.has(data.operation) && !uuidPattern.test(data.id ?? '')) ||
            (requiresName.has(data.operation) && (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 40)) ||
            (data.rank != null && (typeof data.rank !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(data.rank)))) return respond(400,denied);
        if (requiresRole.has(data.operation) && !roles.has(data.role)) return respond(400,denied);
        if (data.operation === 'assign-rank' &&
            (typeof data.address !== 'string' || !/^\d{4}-\d{2}-\d{2}:(lunch|dinner)$/.test(data.address))) return respond(400,denied);
        const authorization = request.headers.get('Authorization');
        if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization ?? '')) return respond(403,denied);
        const actor = await managerId(authorization);
        if (!uuidPattern.test(actor ?? '')) return respond(403,denied);
        const proof = requiresPin.has(data.operation) ? await pinProof(data) : null;
        if (requiresPin.has(data.operation) && !proof) return respond(400,denied);
        const result = await database.manage(actor,data.operation,requiresId.has(data.operation) ? data.id : null,
          requiresName.has(data.operation) ? data.name : null,data.operation === 'assign-rank' ? data.rank ?? null : null,
          data.operation === 'assign-rank' ? data.address : null,proof,requiresRole.has(data.operation) ? data.role : null);
        // The manager page needs the protected station address to pair a device.
        if (data.operation === 'list' && result?.ok) result.station = config.stationOrigin + '/employee-station.html';
        const status = result?.ok ? 200 : data.operation === 'enroll' && result?.code === 'pairing_rate_limited' ? 429
          : result?.code === 'no_station' ? 409 : 403;
        return respond(status,result ?? denied);
      }
      if (request.headers.has('Authorization')) return respond(403,denied);
      if (data.operation === 'pair') {
        if (typeof data.code !== 'string' || !keyPattern.test(data.code)) return respond(403,denied);
        const result = await database.pair(await digest(data.code));
        return respond(result?.ok ? 200 : 403,result ?? denied);
      }
      if (typeof data.post !== 'string' || !keyPattern.test(data.post)) return respond(403,denied);
      const post = await digest(data.post);
      if (data.operation === 'profiles') return respond(200,{ok:true,profiles:await database.profiles(post)});
      if (data.operation === 'open') {
        if (!uuidPattern.test(data.employee ?? '')) return respond(403,denied);
        const proof = await pinProof(data);
        if (!proof) return respond(403,denied);
        const result = await database.open(post,data.employee,proof);
        return respond(result?.ok ? 200 : 403,result ?? denied);
      }
      if (typeof data.session !== 'string' || !keyPattern.test(data.session)) return respond(403,denied);
      const token = await digest(data.session);
      if (data.operation === 'close') {
        await database.close(post,token);
        return respond(200,{ok:true});
      }
      if (data.operation === 'snapshot') {
        const value = await database.snapshot(post,token);
        return respond(value?.ok ? 200 : 403,value ?? denied);
      }
      if (data.operation === 'reassignment' &&
          typeof data.reservation === 'string' && uuidPattern.test(data.reservation) &&
          typeof data.version === 'string' && uuidPattern.test(data.version) &&
          (data.destination == null || (typeof data.destination === 'string' && uuidPattern.test(data.destination)))) {
        const result = await database.reassignment(post,token,data.reservation,data.version,data.destination ?? null);
        return respond(result?.ok ? 200 : result?.code === 'conflict' ? 409 : 403,result ?? denied);
      }
      if (data.operation === 'action' && actions.has(data.action) &&
          uuidPattern.test(data.reservation ?? '') && uuidPattern.test(data.version ?? '')) {
        const result = await database.action(post,token,data.action,data.reservation,data.version);
        return respond(result?.ok ? 200 : result?.code === 'conflict' ? 409 : 403,result ?? denied);
      }
      return respond(403,denied);
    } catch {
      return respond(503,{ok:false,code:'unavailable'});
    } finally {
      delete data.pin;
      delete data.code;
      delete data.post;
      delete data.session;
    }
  };
}
