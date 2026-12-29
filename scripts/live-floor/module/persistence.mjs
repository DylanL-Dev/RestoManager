/* Wire format v1 uses editor table keys. Catalog labels and service data never travel with it. */
export function validateFloorDocument(p, catalog) {
  const invalid = () => { throw Error('Format, géométrie ou catalogue incompatible.'); };
  const exact = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) &&
    Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o,k));
  const range = (v,a,b) => Number.isFinite(v) && v >= a && v <= b;
  const list = (a,max) => Array.isArray(a) && a.length <= max;
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (!exact(p,['version','rooms','pos','decor','sections']) || p.version !== 1 ||
      !list(p.rooms,128) || !p.rooms.length || !list(p.decor,2000) || !list(p.sections,128) ||
      !p.pos || typeof p.pos !== 'object' || Array.isArray(p.pos) ||
      new TextEncoder().encode(JSON.stringify(p)).length > 524288) invalid();
  const rooms = new Map(), ids = new Set(), assigned = new Set();
  const roomIds = catalog && new Set(catalog.rooms.map(r => r.id));
  const tableRooms = catalog && new Map(catalog.tables.map(t => ['t-'+t.id,t.roomId]));
  for (const r of p.rooms) {
    if (!exact(r,['id','x','y','w','h','floor','wins']) || typeof r.id !== 'string' || !uuid.test(r.id) ||
        rooms.has(r.id) || roomIds && !roomIds.has(r.id) || !range(r.x,-100000,100000) ||
        !range(r.y,-100000,100000) || !range(r.w,100,30000) || !range(r.h,100,30000) ||
        !['pl','carpet'].includes(r.floor) || !list(r.wins,32)) invalid();
    for (const w of r.wins) {
      if (!exact(w,['side','a','b']) || !['l','r','t','b'].includes(w.side) ||
          !range(w.a,0,w.b) || w.a >= w.b || !range(w.b,0,['l','r'].includes(w.side) ? r.h : r.w)) invalid();
    }
    rooms.set(r.id,r);
  }
  if (roomIds && rooms.size !== roomIds.size) invalid();
  function located(o) {
    const r = rooms.get(o.room);
    return r && range(o.x,r.x,r.x+r.w) && range(o.y,r.y,r.y+r.h) && range(o.r,0,359);
  }
  for (const [key,t] of Object.entries(p.pos)) {
    const plain=exact(t,['room','x','y','r','type']);
    const sized=exact(t,['room','x','y','r','type','w','h']) && range(t.w,20,600) && range(t.h,20,600) &&
      (typeof t.type==='string' && !/^(?:round|square|high$)/.test(t.type) || t.w===t.h);
    if (!key.startsWith('t-') || !uuid.test(key.slice(2)) || !(plain || sized) ||
        !located(t) || tableRooms && tableRooms.get(key) !== t.room ||
        !['round2','round4','round8','square2','square4','rect6','rect8','rect10','bench','high'].includes(t.type)) invalid();
  }
  for (const d of p.decor) {
    if (!exact(d,['id','type','room','x','y','w','h','r','label']) || !located(d) ||
        typeof d.id !== 'string' || d.id.length > 128 || !/^(d[0-9a-f-]+|ad-[a-z0-9-]+)$/.test(d.id) ||
        ids.has(d.id) || !range(d.w,1,30000) || !range(d.h,1,30000) ||
        !['entry','exit','kitchen','passage','bar','plant','sofa','wall','pillar'].includes(d.type) ||
        typeof d.label !== 'string' || d.label.length > 64) invalid();
    ids.add(d.id);
  }
  for (const s of p.sections) {
    if (!exact(s,['id','name','color','tables']) || typeof s.id !== 'string' || !/^w[0-9a-f-]{1,64}$/.test(s.id) ||
        ids.has(s.id) || typeof s.name !== 'string' || !s.name.trim() || s.name.length > 40 ||
        typeof s.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(s.color) || !Array.isArray(s.tables)) invalid();
    ids.add(s.id);
    for (const key of s.tables) {
      if (typeof key !== 'string' || !Object.hasOwn(p.pos,key) || assigned.has(key)) invalid();
      assigned.add(key);
    }
  }
  return p;
}

// When Gestion adds rooms, expand the editable draft only. Existing room
// geometry and assignments must still validate; removals and moves are not
// guessed, and published documents never enter this path.
export function appendCatalogRoomsToDraft(doc,catalog) {
  validateFloorDocument(doc);
  const known=new Set(doc.rooms.map(room=>room.id));
  const pending=catalog.rooms.filter(room=>!known.has(room.id));
  if (!pending.length) return validateFloorDocument(doc,catalog);
  const rooms=[...doc.rooms];
  let right=Math.max(...rooms.map(room=>room.x+room.w),-140);
  let bottom=Math.max(...rooms.map(room=>room.y+room.h),-140);
  for (const {id} of pending) {
    const x=right+140,y=x<=100000?0:bottom+140;
    const room={id,x:x<=100000?x:0,y,w:560,h:380,floor:'carpet',wins:[]};
    rooms.push(room);
    right=Math.max(right,room.x+room.w); bottom=Math.max(bottom,room.y+room.h);
  }
  return validateFloorDocument({...doc,rooms},catalog);
}

// A published revision is immutable. Project only the compatible parts for
// service: never move a table to a different room in a published drawing.
export function projectPublishedFloorDocument(doc,catalog) {
  validateFloorDocument(doc);
  const knownRooms=new Set(catalog.rooms.map(r=>r.id));
  const tableRooms=new Map(catalog.tables.map(t=>['t-'+t.id,t.roomId]));
  const rendered=structuredClone(doc);
  rendered.rooms=rendered.rooms.filter(r=>knownRooms.has(r.id));
  if (!rendered.rooms.length) throw Error('Format, géométrie ou catalogue incompatible.');
  const rooms=new Set(rendered.rooms.map(r=>r.id));
  rendered.pos=Object.fromEntries(Object.entries(rendered.pos).filter(([id,p])=>rooms.has(p.room) && tableRooms.get(id)===p.room));
  rendered.decor=rendered.decor.filter(d=>rooms.has(d.room));
  for (const section of rendered.sections) section.tables=section.tables.filter(id=>Object.hasOwn(rendered.pos,id));
  return rendered;
}

// Each editor tab keeps its own pending copy across reloads. Readers never share unsent edits.
export function floorDraftSession({scope, currentScope, api, storage, online, changed, beforeReceive=()=>{}, delay=650}) {
  const key = 'rm-livefloor:recovery:v1:' + scope;
  const s = {draft:null, published:null, version:0, publishedVersion:0, dirty:false,
    ready:false, conflict:false, busy:false, message:'Chargement du plan…', cacheFailed:false};
  let closed=false, timer, dirtyAt=0, blocked=false;
  const active = () => !closed && currentScope() === scope;
  const signal = message => { s.message=message; if (active()) changed(s); };
  function cache() {
    try {
      if (s.dirty) storage.setItem(key,JSON.stringify({base:s.version,draft:s.draft}));
      else storage.removeItem(key);
      s.cacheFailed=false;
    } catch { s.cacheFailed=true; }
  }
  try {
    const raw = storage.getItem(key);
    if (raw) {
      const local=JSON.parse(raw);
      if (!Number.isSafeInteger(local.base) || local.base<0) throw Error();
      // Keep even a rejected local document available for export. Rendering and writes validate it.
      if (!local.draft || local.draft.version!==1) throw Error();
      Object.assign(s,{draft:local.draft,version:local.base,dirty:true});
    }
  } catch { s.cacheFailed=true; }
  function schedule() {
    clearTimeout(timer);
    if (active() && online() && s.ready && s.dirty && !s.conflict && !s.busy && !blocked)
      timer=setTimeout(() => void save(),delay);
  }
  function failure(error) {
    if (['40001','PT409'].includes(error?.code)) {
      s.conflict=true;
      signal('Conflit · votre copie est conservée. Exportez-la ou rechargez le serveur.');
    } else {
      blocked=true;
      signal(error?.code === '42501' ? 'Accès refusé · vérifiez votre session.' :
        error?.code === '22023' ? 'Plan refusé · vérifiez le catalogue et les dimensions.' :
        'Synchronisation indisponible · réessayez après reconnexion.');
    }
  }
  function edit(payload) {
    if (!active()) return;
    s.draft=payload; s.dirty=true; dirtyAt++; blocked=false;
    cache();
    if (!s.conflict) signal(online() ? 'Modifications à enregistrer' : 'Hors ligne · brouillon local');
    schedule();
  }
  async function refresh({discard=false}={}) {
    if (!active() || s.busy) return false;
    if (!online()) { signal('Hors ligne · reprise à la reconnexion'); return false; }
    const at=dirtyAt;
    s.busy=true;
    try {
      const row=await api.read();
      if (!active()) return false;
      beforeReceive();
      const version=row?.draft_version ?? 0;
      if ((row?.published_version ?? 0)!==s.publishedVersion) s.published=row?.published ?? null;
      s.publishedVersion=row?.published_version ?? 0;
      if (s.dirty && !(discard && at===dirtyAt) && version!==s.version) {
        s.conflict=true;
      } else if (!s.dirty || discard && at===dirtyAt) {
        if (discard || version!==s.version || !s.ready) s.draft=row?.draft ?? null;
        Object.assign(s,{version,dirty:false,conflict:false});
        if (discard) cache();
      }
      s.ready=true; blocked=false;
      signal(s.conflict ? 'Conflit · exportez votre copie avant de recharger le serveur.' :
        s.dirty ? 'Modifications à enregistrer' : 'Brouillon à jour');
      return true;
    } catch (e) { if (active()) failure(e); return false; }
    finally { s.busy=false; if (active()) { changed(s); schedule(); } }
  }
  async function save() {
    clearTimeout(timer);
    if (!active() || s.busy || s.conflict || !s.dirty) return false;
    if (!s.ready || !online()) return refresh();
    const at=dirtyAt, base=s.version;
    s.busy=true; blocked=false; signal('Enregistrement du brouillon…');
    try {
      try { validateFloorDocument(s.draft); }
      catch { throw Object.assign(Error(),{code:'22023'}); }
      const version=await api.save(base,s.draft);
      if (!active()) return false;
      if (version!==base+1) throw Error();
      s.version=version; s.dirty=at!==dirtyAt; cache();
      signal(s.dirty ? 'Modifications à enregistrer' : 'Brouillon enregistré');
      return true;
    } catch (e) { if (active()) failure(e); return false; }
    finally { s.busy=false; if (active()) { changed(s); schedule(); } }
  }
  async function publish() {
    if (!active() || !online() || !s.ready || s.busy || s.conflict || s.dirty || !s.version) return false;
    const payload=s.draft, previous=s.publishedVersion;
    s.busy=true; signal('Publication…');
    try {
      const version=await api.publish(s.version,previous);
      if (!active()) return false;
      if (version!==previous+1) throw Error();
      s.publishedVersion=version; s.published=payload;
      signal('Plan publié'); return true;
    } catch(e) { if(active()) failure(e); return false; }
    finally { s.busy=false; if(active()) { changed(s); schedule(); } }
  }
  return {state:s,edit,refresh,save,publish,close(){closed=true;clearTimeout(timer);}};
}
