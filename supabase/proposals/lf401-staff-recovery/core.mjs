import { DEV_RECOVERY_ORIGINS, RECOVERY_PATH, validPassword } from '../../../ui/staff-recovery/contract.mjs';

const encode = new TextEncoder();
const decode = new TextDecoder();
const bytes = value => encode.encode(value);
const hex = data => Array.from(new Uint8Array(data), byte => byte.toString(16).padStart(2,'0')).join('');
const random = length => crypto.getRandomValues(new Uint8Array(length));
const base64 = value => btoa(String.fromCharCode(...new Uint8Array(value)));
const from64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const makeProof = () => base64(random(32)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const proofPattern = /^[a-zA-Z0-9_-]{43}$/;
const digest = async value => hex(await crypto.subtle.digest('SHA-256',bytes(value)));
const neutral = Object.freeze({ state:'requested' });
const invalid = Object.freeze({ state:'invalid' });
const uncertain = Object.freeze({ state:'uncertain' });

function emailAddress(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length<=254 && /^[^\s@]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ? email : null;
}

function identifies(user, { email, id }) {
  return user?.id===id && emailAddress(user.email)===email &&
    Boolean(user.email_confirmed_at) && user.is_anonymous!==true;
}

async function boundedJSON(request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error('missing body');
  let size = 0;
  let json = '';
  const decoder = new TextDecoder('utf-8',{fatal:true});
  for (;;) {
    const {value,done} = await reader.read();
    if (done) return JSON.parse(json + decoder.decode());
    size += value.byteLength;
    if (size>2048) {
      void reader.cancel().catch(()=>{});
      throw Error('body too large');
    }
    json += decoder.decode(value,{stream:true});
  }
}

export function staffRecovery({ store, auth, mail, trustedSource, vaultKey, budgetKey }) {
  if (![vaultKey,budgetKey].every(key=>key instanceof Uint8Array && key.byteLength===32) ||
      !vaultKey.some((byte,index)=>byte!==budgetKey[index])) throw Error('invalid recovery configuration');
  const vault = crypto.subtle.importKey('raw',vaultKey,'AES-GCM',false,['encrypt','decrypt']);
  const budget = crypto.subtle.importKey('raw',budgetKey,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const rateKey = async (label,value) =>
    hex(await crypto.subtle.sign('HMAC',await budget,bytes(JSON.stringify([label,value]))));
  const binding = ({ kind, origin, digest }) => JSON.stringify([kind,origin,digest]);

  async function seal(value, context) {
    const iv = random(12);
    const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(context)},
      await vault,bytes(JSON.stringify(value)));
    return base64(iv)+'.'+base64(data);
  }

  async function unseal(value, context) {
    const [nonce, data] = value.split('.');
    const result = await crypto.subtle.decrypt({name:'AES-GCM',iv:from64(nonce),additionalData:bytes(context)},
      await vault,from64(data));
    return JSON.parse(decode.decode(result));
  }

  async function createProof(kind, origin, value, seconds) {
    const proof = makeProof();
    const item = { kind, origin, digest:await digest(proof) };
    await store.put({ ...item, seconds, sealed:await seal(value,binding(item)) });
    return proof;
  }

  async function consume(kind, origin, proof) {
    if (typeof proof!=='string' || !proofPattern.test(proof)) return null;
    const item = { kind, origin, digest:await digest(proof) };
    const sealed = await store.consume(item);
    return sealed ? await unseal(sealed,binding(item)) : null;
  }

  async function open(origin, proof) {
    const record = await consume('link',origin,proof);
    if (!record || await store.staff(record.email,record.id)!==record.id) return invalid;
    const access = await auth.exchange(record.hash);
    if (!access) return invalid;
    let issued = false;
    try {
      const current = await auth.user(access);
      if (!identifies(current,record) || await store.staff(record.email,record.id)!==record.id) return invalid;
      const grant = await createProof('grant',origin,{id:record.id,email:record.email,access},300);
      issued = true;
      return {state:'ready',grant};
    } finally {
      if (!issued) await auth.revoke(access,'local');
    }
  }

  async function finish(origin, {grant,password,confirmation}) {
    if (!validPassword(password,confirmation)) return {state:'password'};
    const record = await consume('grant',origin,grant);
    if (!record) return invalid;
    let sent = false;
    let changed = false;
    let revoked = false;
    try {
      await store.guardedChange(record,async () => {
        if (!identifies(await auth.user(record.access),record)) return;
        sent = true;
        changed = (await auth.password(record.access,password))?.id===record.id;
        revoked = await auth.revoke(record.access,'global');
      });
    } catch {
      return uncertain;
    } finally {
      if (!revoked) await auth.revoke(record.access,'local');
    }
    return changed && revoked ? {state:'changed'} : sent ? uncertain : invalid;
  }

  // Pull from an internal worker only. Claiming the job commits before any
  // external operation. Network uncertainty never triggers a second delivery.
  async function workOne() {
    const sealed = await store.nextJob();
    if (!sealed) return false;
    try {
      const {email,origin} = await unseal(sealed,'job');
      if (!DEV_RECOVERY_ORIGINS.includes(origin)) return true;
      const id = await store.staff(email);
      if (!id) return true;
      const page = origin+RECOVERY_PATH;
      const hash = await auth.issue(email,page,id);
      if (!hash || await store.staff(email,id)!==id) return true;
      const proof = await createProof('link',origin,{email,id,hash},600);
      await mail.send({ to:email, href:page+'#recover='+proof, minutes:10 });
    } catch { /* A fresh explicit request is required after an uncertain delivery. */ }
    return true;
  }

  async function prune() {
    for (const item of await store.prune()) {
      if (item.kind!=='grant') continue;
      try {
        const record = await unseal(item.sealed,binding(item));
        await auth.revoke(record.access,'local');
      } catch { /* The grant is already spent. No refresh credential is retained. */ }
    }
  }

  function result(origin,value,status=200) {
    const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Vary':'Origin'};
    if (origin) Object.assign(headers,{
      'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST',
      'Access-Control-Allow-Headers':'Content-Type'
    });
    if (status===204) return new Response(null,{status,headers});
    return Response.json(value,{status,headers});
  }

  async function handle(request) {
    const origin = request.headers.get('Origin');
    if (!DEV_RECOVERY_ORIGINS.includes(origin)) return result(null,invalid,403);
    if (request.method==='OPTIONS') return result(origin,null,204);
    if (request.method!=='POST' || request.headers.get('Content-Type')?.split(';')[0]!=='application/json') {
      return result(origin,invalid,405);
    }
    let input;
    try { input = await boundedJSON(request); } catch { return result(origin,invalid,400); }
    const source = async () => rateKey('source',String(await trustedSource(request) || 'shared').slice(0,128));

    if (input?.operation==='request') {
      try {
        const email = emailAddress(input.email);
        if (email) await store.enqueue({
          sealed:await seal({email,origin},'job'), source:await source(), address:await rateKey('address',email)
        });
      } catch { /* The acknowledgement is independent of identity and delivery. */ }
      return result(origin,neutral,202);
    }

    try {
      if (!await store.allowProof(await source())) return result(origin,invalid,429);
      switch (input?.operation) {
        case 'open': return result(origin,await open(origin,input.proof));
        case 'finish': return result(origin,await finish(origin,input));
        case 'cancel': {
          const record = await consume('grant',origin,input.grant);
          if (record) await auth.revoke(record.access,'local');
          return result(origin,invalid);
        }
        default: return result(origin,invalid,400);
      }
    } catch { return result(origin,uncertain,503); }
  }

  return {handle,workOne,prune};
}
