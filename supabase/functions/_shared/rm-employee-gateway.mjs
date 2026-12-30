// Both manager origins point to the same DEV application. The station must
// remain independent of either manager address.
const DEV_MANAGER_ALIAS = 'https://dev.livefloor.fr';
const NATIVE_STATION_DEV = 'https://livefloor-employee-dev.onrender.com';
const nativePrefix = 'rm366-native-v1:';
const keyPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function validServiceAddress(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}:(?:lunch|dinner)$/.test(value) || value.startsWith('0000-')) return false;
  const day = value.slice(0,10), stamp = Date.parse(day+'T12:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === day;
}

const workOperations = new Map([
 ['work-policy-read','read'],['work-policy-set-ranks','set-ranks'],
 ['work-policy-set-permissions','set-permissions'],['work-policy-set-reinforcement','set-reinforcement'],
 ['work-policy-clear-reinforcement','clear-reinforcement']
]);
const exactKeys=(value,keys)=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).sort().join(',')===keys.slice().sort().join(','));
const managerWalkinOperations = new Set(['manager-walkin-read','manager-walkin-resolve']);
const managerWalkinPhases = new Set(['prepared','installed','cancelled']);
function managerWalkinCommand(data) {
  if (data.operation === 'manager-walkin-read') return exactKeys(data,['operation']) ? {} : null;
  if (!exactKeys(data,['operation','post','command','phase']) ||
      typeof data.post !== 'string' || !uuidPattern.test(data.post) ||
      typeof data.command !== 'string' || !uuidPattern.test(data.command) || !managerWalkinPhases.has(data.phase)) return null;
  return {post:data.post,command:data.command,phase:data.phase};
}
function managerWalkinList(value) {
  if (!exactKeys(value,['ok','hasMore','attempts']) || value.ok!==true || typeof value.hasMore!=='boolean' ||
      !Array.isArray(value.attempts) || value.attempts.length>20 || value.attempts.some(row=>
        !exactKeys(row,['post','postLabel','command','phase','receipt']) ||
        typeof row.post!=='string' || !uuidPattern.test(row.post) || typeof row.command!=='string' ||
        typeof row.postLabel!=='string' || !row.postLabel.trim() || [...row.postLabel].length>40 || uuidPattern.test(row.postLabel.trim()) ||
        !uuidPattern.test(row.command) || !managerWalkinPhases.has(row.phase) ||
        !['absent','confirmed','inconsistent'].includes(row.receipt))) return null;
  return value;
}
function workCommand(data){
 const action=workOperations.get(data.operation);
 if(!action)return null;
 const needsId=['set-permissions','set-reinforcement','clear-reinforcement'].includes(action);
 if(!exactKeys(data,needsId?['operation','id','settings']:['operation','settings'])||
   (needsId&&(typeof data.id!=='string'||!uuidPattern.test(data.id))))return null;
 const settings=data.settings;
 if(action==='read'||action==='clear-reinforcement'){
  if(!exactKeys(settings,[]))return null;
 }else if(action==='set-ranks'){
  if(!exactKeys(settings,['ranksEnabled'])||typeof settings.ranksEnabled!=='boolean')return null;
 }else if(action==='set-permissions'){
  if(!exactKeys(settings,['workWithoutRank','allergiesAllowed'])||typeof settings.workWithoutRank!=='boolean'||typeof settings.allergiesAllowed!=='boolean')return null;
 }else if(action==='set-reinforcement'){
  if(!exactKeys(settings,['rankId','service','minutes'])||typeof settings.rankId!=='string'||!/^[a-z0-9_-]{1,64}$/i.test(settings.rankId)||
    !validServiceAddress(settings.service)||![15,30,60,120].includes(settings.minutes))return null;
 }
 return {action,id:needsId?data.id:null,settings};
}
// Called only AFTER the existing managerId has verified the same bearer with GoTrue.
// Decoding does not authorize anything: PostgreSQL rechecks the exact session row and actor/tenant/role.
function verifiedManagerSession(authorization,actor){
 try{
  const payload=authorization.slice(7).split('.')[1];
  if(payload.length>8192)return null;
  const raw=atob(payload.replace(/-/g,'+').replace(/_/g,'/'));
  const value=JSON.parse(new TextDecoder().decode(Uint8Array.from(raw,c=>c.charCodeAt(0))));
  return value?.sub===actor&&typeof value.session_id==='string'&&uuidPattern.test(value.session_id)?value.session_id:null;
 }catch{return null;}
}

const management = new Set(['list','enroll','rotate-post','revoke-post','create-profile','rename-profile','reset-pin','revoke-profile','assign-rank',
  'set-role','unlock-profile']);
const actions = new Set(['accompany','install','release','cancel-claim']);
const walkinFields = new Set(['operation','post','session','command','table','service','guests','contract']);
const walkinRecoveryFields = new Set(['operation','post','session','command']);
const walkinConflicts = new Set(['STALE_SERVICE','COMMAND_CHANGED','OUTSIDE_SERVICE','ROOM_UNAVAILABLE',
  'HOLD_CONFLICT','TABLE_CONFLICT','INVALID_INPUT','CLAIMED_ELSEWHERE','CAPACITY_UNPLACED']);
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
  const nativeRaw = env('RM_EMPLOYEE_NATIVE_STATION_ORIGIN');
  const nativeStationOrigin = nativeRaw == null || nativeRaw === '' ? null : origin('RM_EMPLOYEE_NATIVE_STATION_ORIGIN');
  if ((nativeRaw != null && nativeRaw !== '' && nativeStationOrigin !== NATIVE_STATION_DEV) || stationOrigin === NATIVE_STATION_DEV) return null;
  const pepper = env('RM_EMPLOYEE_PIN_PEPPER');
  const project = 'https://' + devProject + '.supabase.co';
  if (env('RM_EMPLOYEE_GATEWAY') !== 'protected-dev' || env('SUPABASE_URL') !== project ||
      managerOrigin !== 'https://restomanager-v3-supabase-integration.onrender.com' || !stationOrigin ||
      (managerOrigin === stationOrigin || stationOrigin === DEV_MANAGER_ALIAS) || !keyPattern.test(pepper ?? '')) return null;
  return {managerOrigin,managerOrigins:Object.freeze([managerOrigin,DEV_MANAGER_ALIAS]),stationOrigin,nativeStationOrigin,pepper,project};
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
  function signingKey() {
    return pepperKey ??= crypto.subtle.importKey('raw',Uint8Array.from(config.pepper.match(/../g),v=>parseInt(v,16)),
      {name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  }
  const walkinProofInput = (post,token,employee,command) =>
    encoder.encode(JSON.stringify(['rm366-walkin-installed-v2',post,token,employee,command]));
  async function pinProof(data) {
    if (!/^[0-9]{4}$/.test(data.pin ?? '') || typeof data.pin !== 'string') return null;
    try {
      return encode(await crypto.subtle.sign('HMAC',await signingKey(),encoder.encode(data.pin)));
    } finally { delete data.pin; }
  }
  // Domain-separate native credentials, pair codes and session tokens. The SQL issuer
  // must use exactly this prefix for new native posts. Historical QA hashes remain unchanged.
  const digest = async (value, native) => encode(await crypto.subtle.digest('SHA-256',encoder.encode((native ? nativePrefix : '') + value)));
  function stationFor(provenance, legacyFallback = false) {
    if (provenance === 'native') return config.nativeStationOrigin ? config.nativeStationOrigin + '/employee-station.html' : null;
    if (provenance === 'legacy_auth' || (legacyFallback && provenance === undefined && !config.nativeStationOrigin)) return config.stationOrigin + '/employee-station.html';
    return null;
  }

  return async request => {
    const origin = request.headers.get('Origin');
    const manager = config && (origin === config.managerOrigin || config.managerOrigins?.includes(origin));
    const native = Boolean(config?.nativeStationOrigin && origin === config.nativeStationOrigin);
    const station = config && (origin === config.stationOrigin || native);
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
        if (managerWalkinOperations.has(data.operation)) {
          const input = managerWalkinCommand(data);
          if (!input) return respond(400,denied);
          const authorization = request.headers.get('Authorization');
          if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization??'')) return respond(403,denied);
          const actor = await managerId(authorization);
          if (typeof actor !== 'string' || !uuidPattern.test(actor)) return respond(403,denied);
          const authSession = verifiedManagerSession(authorization,actor);
          if (!authSession) return respond(403,denied);
          try {
            const reading = data.operation === 'manager-walkin-read';
            const result = reading
              ? await database.managerWalkinRead(actor,authSession)
              : await database.managerWalkinResolve(actor,authSession,input.post,input.command,input.phase);
            if (result?.ok!==true) return respond(403,denied);
            const output = reading ? managerWalkinList(result) : {ok:true};
            return output ? respond(200,output) : respond(503,{ok:false,code:'unavailable'});
          } catch (error) {
            if (error?.code === '42501') return respond(403,denied);
            if (error?.code === 'PT409') return respond(409,{ok:false,code:'conflict',
              detail:error.detail === 'RECEIPT_MISMATCH' ? 'RECEIPT_MISMATCH' : 'COMMAND_CHANGED'});
            throw error;
          }
        }
        if(workOperations.has(data.operation)){
          const command=workCommand(data);
          if(!command)return respond(400,denied);
          const authorization=request.headers.get('Authorization');
          if(!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization??''))return respond(403,denied);
          const actor=await managerId(authorization);
          if(typeof actor!=='string'||!uuidPattern.test(actor))return respond(403,denied);
          const authSession=verifiedManagerSession(authorization,actor);
          if(!authSession||typeof database.workPolicy!=='function')return respond(403,denied);
          const result=await database.workPolicy(actor,authSession,command.action,command.id,command.settings);
          return respond(result?.ok?200:403,result??denied);
        }
        if (!management.has(data.operation) || (requiresId.has(data.operation) && !uuidPattern.test(data.id ?? '')) ||
            (requiresName.has(data.operation) && (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 40)) ||
            (data.rank != null && (typeof data.rank !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(data.rank)))) return respond(400,denied);
        if (requiresRole.has(data.operation) && !roles.has(data.role)) return respond(400,denied);
        if ((data.operation === 'assign-rank' || (data.operation === 'list' && data.address != null))
            && !validServiceAddress(data.address)) return respond(400,denied);
        const authorization = request.headers.get('Authorization');
        if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization ?? '')) return respond(403,denied);
        const actor = await managerId(authorization);
        if (!uuidPattern.test(actor ?? '')) return respond(403,denied);
        const proof = requiresPin.has(data.operation) ? await pinProof(data) : null;
        if (requiresPin.has(data.operation) && !proof) return respond(400,denied);
        const result = await database.manage(actor,data.operation,requiresId.has(data.operation) ? data.id : null,
          requiresName.has(data.operation) ? data.name : null,data.operation === 'assign-rank' ? data.rank ?? null : null,
          ['list','assign-rank'].includes(data.operation) ? data.address ?? null : null,proof,requiresRole.has(data.operation) ? data.role : null);
        // The manager page needs the protected station address to pair a device.
        if (data.operation === 'list' && result?.ok) {
          if (config.nativeStationOrigin && (typeof result.autonomousEnrollment !== 'boolean' || !Array.isArray(result.posts))) return respond(403,denied);
          if (result.autonomousEnrollment === true && !config.nativeStationOrigin) return respond(403,denied);
          result.station = (result.autonomousEnrollment === true ? config.nativeStationOrigin : config.stationOrigin) + '/employee-station.html';
          if (Array.isArray(result.posts)) {
            for (const post of result.posts) {
              const station = stationFor(post?.postOrigin,true);
              if (!station) return respond(403,denied);
              post.station = station;
            }
          }
        }
        if (['enroll','rotate-post'].includes(data.operation) && result?.ok) {
          const station = stationFor(result.postOrigin,true);
          if (!station) return respond(403,denied);
          result.station = station;
        }
        const status = result?.ok ? 200 : data.operation === 'enroll' && result?.code === 'pairing_rate_limited' ? 429
          : result?.code === 'no_station' ? 409 : 403;
        return respond(status,result ?? denied);
      }
      if (request.headers.has('Authorization')) return respond(403,denied);
      if (data.operation === 'pair') {
        if (typeof data.code !== 'string' || !keyPattern.test(data.code)) return respond(403,denied);
        const result = await database.pair(await digest(data.code,native));
        return respond(result?.ok ? 200 : 403,result ?? denied);
      }
      if (typeof data.post !== 'string' || !keyPattern.test(data.post)) return respond(403,denied);
      const post = await digest(data.post,native);
      if (data.operation === 'profiles') return respond(200,{ok:true,profiles:await database.profiles(post)});
      if (data.operation === 'open') {
        if (!uuidPattern.test(data.employee ?? '')) return respond(403,denied);
        const proof = await pinProof(data);
        if (!proof) return respond(403,denied);
        const result = await database.open(post,data.employee,proof);
        return respond(result?.ok ? 200 : 403,result ?? denied);
      }
      if (typeof data.session !== 'string' || !keyPattern.test(data.session)) return respond(403,denied);
      const token = await digest(data.session,native);
      if (data.operation === 'close') {
        await database.close(post,token);
        return respond(200,{ok:true});
      }
      if (data.operation === 'snapshot') {
        const value = await database.snapshot(post,token);
        return respond(value?.ok ? 200 : 403,value ?? denied);
      }
      if (['walkin-prepare','walkin-exterior','walkin-reconcile','walkin-ack','walkin-auto-ack'].includes(data.operation)) {
        const automatic = data.operation==='walkin-auto-ack';
        const recovery = data.operation==='walkin-reconcile' || data.operation==='walkin-ack' || automatic;
        const reconcile = data.operation==='walkin-reconcile';
        const fields = recovery ? walkinRecoveryFields : walkinFields;
        if ((automatic ? !exactKeys(data,['operation','post','session','command','employee','proof']) :
            Object.keys(data).some(key=>!fields.has(key))) ||
            (reconcile ? Object.hasOwn(data,'command') : typeof data.command!=='string' || !uuidPattern.test(data.command)) ||
            (!recovery && (!validServiceAddress(data.service) || typeof data.table!=='string' || !uuidPattern.test(data.table) ||
            !Number.isSafeInteger(data.guests) || data.guests<1 || data.guests>50))) return respond(400,denied);
        if (!recovery && data.contract!==2) return respond(409,{ok:false,code:'upgrade'});
        try {
          let action = recovery ? data.operation : `${data.operation}:${data.service}:${data.guests}`;
          if (automatic) {
            if (typeof data.employee!=='string' || !uuidPattern.test(data.employee) ||
                typeof data.proof!=='string' || !/^[a-f0-9]{64}$/.test(data.proof)) return respond(400,denied);
            const signature = Uint8Array.from(data.proof.match(/../g),v=>parseInt(v,16));
            if (!await crypto.subtle.verify('HMAC',await signingKey(),signature,
              walkinProofInput(post,token,data.employee,data.command))) return respond(403,denied);
            action = `walkin-auto-ack:${data.employee}`;
          }
          const result = await database.action(post,token,action,data.table??null,data.command??null);
          if (data.operation==='walkin-exterior' && result?.autoAck===true) {
            const {employee,command} = result;
            if (result.ok!==true || result.outcome!=='installed' || command!==data.command ||
                typeof employee!=='string' || !uuidPattern.test(employee)) return respond(503,{ok:false,code:'unavailable'});
            const proof = encode(await crypto.subtle.sign('HMAC',await signingKey(),walkinProofInput(post,token,employee,command)));
            return respond(200,{ok:true,outcome:'installed',command,employee,proof});
          }
          if (result?.ok!==true) return respond(403,denied);
          if (reconcile && typeof result.command==='string' && uuidPattern.test(result.command) &&
              ['installed','cancelled'].includes(result.outcome)) {
            return respond(200,{ok:true,command:result.command,outcome:result.outcome});
          }
          if (recovery && !reconcile) return respond(200,{ok:true});
          if (!recovery && (result.outcome==='installed' ||
              (data.operation==='walkin-prepare' && result.outcome==='prepared'))) return respond(200,{ok:true,outcome:result.outcome});
          return respond(503,{ok:false,code:'unavailable'});
        } catch (error) {
          if (error?.code === '42501') return respond(403,denied);
          if (error?.code === 'PT409') return respond(409,{ok:false,code:'conflict',
            ...(walkinConflicts.has(error.detail) && {detail:error.detail})});
          throw error;
        }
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
