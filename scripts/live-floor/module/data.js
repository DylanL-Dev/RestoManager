/* ================= Données : plan réel de l'app + disposition + réservations ================= */
const SH = {
  round2:{shape:'round',w:62,h:62,seats:2,label:'Ronde 2'}, round4:{shape:'round',w:86,h:86,seats:4,label:'Ronde 4'}, round8:{shape:'round',w:132,h:132,seats:8,label:'Ronde 8'},
  square2:{shape:'square',w:62,h:62,seats:2,label:'Carrée 2'}, square4:{shape:'square',w:84,h:84,seats:4,label:'Carrée 4'},
  rect6:{shape:'rect',w:140,h:80,seats:6,label:'Rect. 6'}, rect8:{shape:'rect',w:186,h:84,seats:8,label:'Rect. 8'}, rect10:{shape:'rect',w:236,h:92,seats:10,label:'Rect. 10'},
  bench:{shape:'bench',w:190,h:60,seats:4,label:'Banquette'}, high:{shape:'round',w:54,h:54,seats:2,label:'Haute',high:true}
};
const SIM_DATE = '2032-11-08', SIM_NOW = 20 * 60 + 4;
const SIM_ROOMS = [{id:'demo-main', name:'Salle principale'}, {id:'demo-prestige', name:'Prestige'}];
const SIM_LINKS = [[11,10],[10,9],[9,8],[6,7],[7,4],[4,2],[12,14],[21,22],[22,23],[16,17]];
const SIM_PLAN = {rooms:SIM_ROOMS, tables:[1,2,3,4,5,6,7,8,9,10,11,12,14,16,17,18,20,21,22,23,24,25].map(number => ({
  id:'demo-table-' + number, number, capacity:[1,16,24].includes(number) ? 4 : number === 25 ? 8 : 2,
  capacityMin:1, roomId:SIM_ROOMS[Number([21,22,23,24].includes(number))].id
}))};
let REAL = true, LAYOUTP = null, SV = null, S = null, snapshot = null;
const clone = o => structuredClone(o);
const appPlan = () => REAL ? snapshot ?? {rooms:[], tables:[]} : SIM_PLAN;
const appChains = () => REAL ? snapshot?.links ?? [] : SIM_LINKS;
const storageKey = () => 'rm-livefloor-2027.5:simulation:' + bridge.scope();
const simRead = () => {
  try { return JSON.parse(localStorage.getItem(storageKey())) ?? {}; } catch { return {}; }
};
function simWrite(update) {
  if (REAL || !bridge.scope()) return;
  try { localStorage.setItem(storageKey(), JSON.stringify({...simRead(), ...update})); return true; } catch { return false; }
}
const serviceRanks = new Map(), rankTemplates = new Map();
const rankKey = () => JSON.stringify([REAL, SV.day, SV.key]);
const ranks = () => serviceRanks.get(rankKey()) ?? (REAL ? LAYOUTP?.sections ?? [] : simRead().sections ?? simSections(LAYOUTP));
const templates = () => REAL ? [...rankTemplates.values()] : simRead().templates ?? [];
function saveTemplate(name, sections) {
  const entry = {name, sections:clone(sections)};
  if (REAL) rankTemplates.set(name, entry);
  else simWrite({templates:[...templates().filter(item => item.name !== name), entry]});
}
function clearPrivateState() {
  snapshot = S = LAYOUTP = E = null;
  serviceRanks.clear();
  rankTemplates.clear();
  hist.length = fut.length = 0;
  clearSurfaces();
}
function clearSurfaces() {
  q.value = ''; sOut = [];
  sres.replaceChildren(); sres.hidden = true;
  for (const id of ['menu', 'pop', 'arrival', 'side', 'tl', 'feed', 'kpis']) {
    const node = root.getElementById(id);
    node?.replaceChildren();
  }
  $('#toastT').textContent = '';
  $('#toast').classList.remove('on');
  svg.replaceChildren();
}
const roomKey = t => String(t.roomId ?? 'main');
function shapeFor(cap) { return cap <= 2 ? 'square2' : cap <= 4 ? 'square4' : cap <= 6 ? 'rect6' : cap <= 8 ? 'rect8' : 'rect10'; }
/* Disposition de départ : composée comme une vraie salle à partir des tables et des fusions de l'app.
   Les groupes fusionnables restent côte à côte (on voit d'un coup d'œil ce qui se rassemble),
   la plus longue chaîne longe la baie vitrée, la suivante devient la banquette du fond,
   les grandes tables vont contre le mur de droite, le bar et l'entrée habillent la salle principale. */
function singleShape(cap) { return cap <= 2 ? 'round2' : cap <= 4 ? 'round4' : cap <= 6 ? 'rect6' : cap <= 8 ? 'rect8' : 'rect10'; }
function groupsOf(ts) {
  const nums = new Set(ts.map(t => t.number)), adj = new Map(ts.map(t => [t.number, new Set()]));
  const chains = appChains().filter(g => g.every(n => nums.has(n)));
  for (const g of chains) for (let i = 1; i < g.length; i++) { adj.get(g[i - 1]).add(g[i]); adj.get(g[i]).add(g[i - 1]); }
  const seen = new Set(), out = [];
  for (const t of [...ts].sort((a, b) => a.number - b.number)) {
    if (seen.has(t.number)) continue;
    const comp = [], st = [t.number]; seen.add(t.number);
    while (st.length) { const n = st.pop(); comp.push(n); for (const m of adj.get(n)) if (!seen.has(m)) { seen.add(m); st.push(m); } }
    const full = chains.filter(g => g.length === comp.length && comp.every(n => g.includes(n))).sort((a, b) => a[0] - b[0])[0];
    let order = full;
    if (!order) { const end = comp.find(n => adj.get(n).size <= 1) ?? Math.min(...comp); order = []; const vis = new Set(); let cur = end;
      while (cur != null) { order.push(cur); vis.add(cur); cur = [...adj.get(cur)].find(m => !vis.has(m)) ?? null; }
      for (const n of comp.sort((a, b) => a - b)) if (!vis.has(n)) order.push(n); }
    out.push(order.map(n => ts.find(x => x.number === n)));
  }
  return out;
}
function autoLayout(plan, x0 = 0) {
  const rooms = [], pos = {}, decor = [], G = 22, P = n => n;
  let first = true;
  for (const r of plan.rooms) {
    const id = String(r.id), ts = plan.tables.filter(t => roomKey(t) === id);
    if (!ts.length) { rooms.push({id, name:r.name, x:x0, y:0, w:560, h:380, floor:'carpet', doors:[], wins:[]}); x0 += 700; continue; }
    const groups = groupsOf(ts), shp = (t, g) => g.length > 1 ? shapeFor(t.capacity) : singleShape(t.capacity), W_ = (t, g) => SH[shp(t, g)].w, H_ = (t, g) => SH[shp(t, g)].h;
    const long = groups.filter(g => g.length >= 3).sort((a, b) => b.length - a.length);
    const vert = long[0] || null, banq = long[1] || null;
    const big = groups.filter(g => g.length === 1 && g[0].capacity >= 6);
    const center = [...long.slice(2), ...groups.filter(g => g.length === 2), ...groups.filter(g => g.length === 1 && g[0].capacity < 6).sort((a, b) => b[0].capacity - a[0].capacity)];
    const gw = g => g.reduce((a, t) => a + W_(t, g), 0) + G * (g.length - 1);
    const left = vert ? 230 : 120, top = first ? 250 : 190, maxRow = Math.max(900, ...center.map(gw));
    const rows = []; let row = [], rw = 0;
    for (const g of center) { const w = gw(g); if (row.length && rw + 140 + w > maxRow) { rows.push(row); row = []; rw = 0; } rw += (row.length ? 140 : 0) + w; row.push(g); }
    if (row.length) rows.push(row);
    const rowW = Math.max(0, ...rows.map(rr => rr.reduce((a, g) => a + gw(g), 0) + 140 * (rr.length - 1)));
    const cx0 = x0 + left, cEnd = cx0 + Math.max(rowW, banq ? gw(banq) : 0);
    const rightW = big.length ? Math.max(...big.map(g => H_(g[0], g))) + 140 : 0;
    const vertH = vert ? vert.reduce((a, t) => a + H_(t, vert), 0) + G * (vert.length - 1) : 0;
    let H = Math.max(top + rows.length * 175 + (banq ? 190 : 90), vertH + 330, big.reduce((a, g) => a + W_(g[0], g) + 70, 0) + 260, 440);
    const W = Math.max(cEnd - x0 + (rightW || 110) + 40, 760);
    rows.forEach((rr, i) => { const y = top + i * 175, w = rr.reduce((a, g) => a + gw(g), 0) + 140 * (rr.length - 1); let x = cx0 + (rowW - w) / 2;
      for (const g of rr) { for (const t of g) { pos[t.id] = {x:Math.round(x + W_(t, g) / 2), y, r:0, type:shp(t, g)}; x += W_(t, g) + G; } x += 140 - G; } });
    if (vert) { let y = Math.round(H / 2 - vertH / 2); for (const t of vert) { pos[t.id] = {x:x0 + 105, y:Math.round(y + H_(t, vert) / 2), r:0, type:shp(t, vert)}; y += H_(t, vert) + G; } }
    if (banq) { let x = cx0, y = H - 92; for (const t of banq) { pos[t.id] = {x:Math.round(x + W_(t, banq) / 2), y, r:0, type:shp(t, banq)}; x += W_(t, banq) + G; }
      decor.push({id:'ad-sofa-' + id, type:'sofa', room:id, x:Math.round(cx0 + gw(banq) / 2), y:H - 30, w:gw(banq) + 40, h:22, r:0, label:''}); }
    if (big.length) { let y = Math.round(H / 2 - (big.reduce((a, g) => a + W_(g[0], g) + 70, 0) - 70) / 2); for (const g of big) { const t = g[0]; pos[t.id] = {x:x0 + W - 40 - rightW / 2, y:Math.round(y + W_(t, g) / 2), r:90, type:shp(t, g)}; y += W_(t, g) + 70; } }
    if (first) decor.push({id:'ad-bar-' + id, type:'bar', room:id, x:Math.round(cx0 + rowW / 2), y:78, w:Math.min(380, Math.max(240, rowW - 80)), h:58, r:0, label:'Bar'});
    for (const [px, py] of [[x0 + 40, 40], [x0 + W - 40, 40], [x0 + W - 40, H - 40]]) decor.push({id:'ad-pl-' + id + '-' + px + '-' + py, type:'plant', room:id, x:px, y:py, w:40, h:40, r:0, label:''});
    if (first) decor.push({id:'ad-in-' + id, type:'entry', room:id, x:Math.round(x0 + Math.min(W - 150, Math.max(cEnd - x0 + 70, W - 220))), y:Math.round(H), w:130, h:16, r:0, label:''},
      {id:'ad-kit-' + id, type:'kitchen', room:id, x:Math.round(x0 + W), y:Math.round(H - 170), w:90, h:16, r:270, label:''});
    rooms.push({id, name:r.name, x:x0, y:0, w:Math.round(W), h:Math.round(H), floor:first ? 'pl' : 'carpet',
      doors:[],
      wins:vert ? [{side:'l', a:110, b:Math.round(H - 110)}] : [{side:'t', a:110, b:Math.round(W - 110)}]});
    x0 += W + 140; first = false;
  }
  return {version:2, rooms, pos, decor, bg:null};
}
function geometryKey(floor) {
  if (!floor) return null;
  const ids = new Map(floor.tables.map(table => [table.number, table.id]));
  const rooms = floor.rooms.map(room => room.id).sort();
  const tables = floor.tables.map(table => [table.id, table.roomId, table.capacity]).sort();
  const links = floor.links.map(pair => pair.map(number => ids.get(number)).sort()).sort();
  return JSON.stringify([rooms, tables, links]);
}
function loadLayout() {
  const base = autoLayout(appPlan());
  if (REAL) return publishedLayout() ?? base;
  const saved = simRead().layout;
  if (saved?.version !== 2) return base;
  const bg=saved.bg;
  const safeImage=typeof bg?.src === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+=*$/.test(bg.src) &&
    Number.isFinite(bg.op) && bg.op >= 0.1 && bg.op <= 1;
  return {...saved,bg:safeImage ? bg : null};
}
function buildItems(l, sections) {
  const plan = appPlan(), items = [];
  for (const t of plan.tables) {
    const p = l.pos[t.id]; if (!p) continue; const k = SH[p.type] ? p.type : shapeFor(t.capacity);
    items.push({id:'t-' + t.id, tableId:t.id, kind:'table', num:t.number, name:'T' + t.number, room:roomKey(t), x:p.x, y:p.y, r:p.r || 0, type:k, ...SH[k], ...(Number.isFinite(p.w) && Number.isFinite(p.h) ? {w:p.w,h:p.h,customSize:true} : {}), seats:Number(t.capacity) || 1, capMin:Number(t.capacityMin) || 1, wt:(sections || []).find(s => (s.tables || []).includes(t.id))?.id || null});
  }
  for (const d of l.decor || []) items.push({...d, kind:'decor'});
  return items;
}
const unplacedTables = l => appPlan().tables.filter(t => !l.pos[t.id]).sort((a, b) => a.number - b.number);
const extents = rooms => { const xs = rooms.flatMap(r => [r.x, r.x + r.w]), ys = rooms.flatMap(r => [r.y, r.y + r.h]); return rooms.length ? {x:Math.min(...xs), y:Math.min(...ys), w:Math.max(...xs) - Math.min(...xs), h:Math.max(...ys) - Math.min(...ys)} : {x:0, y:0, w:800, h:500}; };

function realRes() {
  return bridge.reservations(snapshot, SV);
}
const hours = () => {
  const ticks = [];
  for (let t = Math.ceil(T_MIN / 60) * 60; t <= T_MAX; t += 60) ticks.push(t);
  return ticks;
};

/* Simulation : plan, service et équipes fictifs. */
function simRes() {
  const has = n => appPlan().tables.some(t => t.number === n);
  const R = (name, g, time, tables, status, o = {}) => ({id:nid('s'), rid:null, name, guests:g, time:tm(time), dur:o.dur || 90, inService:true, table:tables ? tables.filter(has).map(n => 'T' + n) : null, status, seatedAt:o.at ? tm(o.at) : null, allergy:o.al || '', vip:!!o.vip, note:o.note || '', hotel:/^Ch\./.test(name), walk:!!o.walk, present:!!o.present});
  return [
    R('Ch. 237 · Martin', 2, '18:25', [2], 'seated', {at:'18:25'}), R('Ch. 274 · Bernard', 4, '18:30', [1], 'seated', {at:'18:30'}),
    R('M. Petit', 2, '19:20', [4], 'seated', {at:'19:20'}), R('Ch. 402 · Richard', 2, '19:00', [5], 'seated', {at:'19:05', vip:true}),
    R('Ch. 205 · Simon', 2, '19:40', [7], 'seated', {at:'19:40'}), R('Laurent', 2, '19:10', [9], 'seated', {at:'19:10'}),
    R('Ch. 330 · David', 2, '19:30', [11], 'seated', {at:'19:30', al:'Noix, arachide'}), R('Anniversaire Moreau', 4, '19:15', [12, 14], 'seated', {at:'19:15', note:'Gâteau à 21:00'}),
    R('Passage', 2, '19:50', [17], 'seated', {at:'19:50', walk:true}), R('Groupe Lefebvre', 6, '19:20', [21, 22, 23], 'seated', {at:'19:22'}),
    R('Séminaire Henry', 8, '19:00', [25], 'seated', {at:'19:02'}),
    R('Mme Guérin', 2, '20:30', [3], 'booked', {vip:true}), R('Ch. 190 · Faure', 2, '20:15', [6], 'booked', {al:'Gluten'}), R('Mme Leroy', 2, '19:55', [8], 'booked'),
    R('Ch. 277 · Mercier', 2, '20:45', [10], 'booked'), R('Ch. 210 · Boyer', 2, '21:00', [20], 'booked'), R('Ch. 333 · Blanc', 2, '21:30', [24], 'booked'), R('Ch. 312 · Chevalier', 2, '21:45', [18], 'booked'),
    R('Ch. 214 · Fontaine', 2, '20:10', null, 'booked', {vip:true}), R('M. Durand', 4, '20:30', null, 'booked', {al:'Fruits à coque'}),
    R('Famille Roussel', 3, '20:00', null, 'waiting', {present:true}), R('Ch. 299 · Noël', 2, '20:20', null, 'booked')
  ].filter(r => !r.table || r.table.length);
}
function simSections(l) {
  const placed = SIM_PLAN.tables.filter(t => l.pos[t.id]).sort((a, b) => l.pos[a.id].x - l.pos[b.id].x).map(t => t.id);
  const third = Math.ceil(placed.length / 3);
  return [['w1','Julie','#a78bfa'], ['w2','Martin','#f472b6'], ['w3','Léa','#38bdf8']]
    .map(([id,name,color], i) => ({id, name, color, tables:placed.slice(i * third, (i + 1) * third)}));
}
function assemble() {
  const l = LAYOUTP;
  const sections = ranks();
  const items = buildItems(l, sections);
  // Published room geometry is independent of whether tables have been placed.
  const rooms = REAL ? l.rooms : l.rooms.filter(rm => items.some(t => t.kind === 'table' && t.room === rm.id));
  S = {rooms:clone(rooms),
    items, merges:appChains().map(pair => pair.map(n => 'T' + n)), waiters:sections.map(({id,name,color}) => ({id,name,color})),
    res:REAL ? realRes() : S?.res ?? simRead().reservations ?? simRes(), bg:l.bg || null, role:S?.role || 'resp'};
}
function saveState() {
  if (mode === 'serve' && S) simWrite({reservations:S.res});
}

function simRows() {
  return S.res.map(r => ({
    id:r.id, client:r.name, guests:r.guests, status:r.status === 'waiting' || r.present && r.status === 'booked' ? 'arrived' :
      r.status === 'booked' ? 'reserved' : r.status,
    tables:(r.table ?? []).map(name => tByName(name)?.num).filter(Number.isInteger),
    date:SIM_DATE, time:hm(r.time), startsAt:new Date(SV.origin + r.time * bridge.minute).toISOString(),
    seatedAt:r.seatedAt == null ? null : new Date(SV.origin + r.seatedAt * bridge.minute).toISOString(),
    duration:r.dur, walkIn:r.walk
  }));
}
function placement(g) {
  const drawnTables = REAL ? new Set(TABLES(S).map(table => table.num)) : null;
  return bridge.placement(REAL, snapshot, SV, REAL ? g.rid : g.id, REAL ? snapshot?.reservations : simRows(), SIM_PLAN, SIM_LINKS, drawnTables);
}
function rank(g) {
  const cand = new Map(TABLES(S).map(t => [t.id, 'no']));
  const {options, message} = placement(g);
  const recs = options.flatMap(plan => {
    const tables = plan.targetTables.map(n => tByName('T' + n));
    if (tables.some(t => !t)) return [];
    tables.forEach(t => cand.set(t.id, 'ok'));
    const changes = plan.changes.map(move => ({
      row:S.res.find(r => (REAL ? r.rid : r.id) === String(move.id)),
      to:move.to.map(n => 'T' + n)
    }));
    const why = plan.label || (changes.length ? 'Permutation proposée' : tables.length > 1 ? 'Fusion autorisée' : 'Table compatible');
    return [{tables, changes, why:[why, ...changes.filter(move => move.row).map(move => move.row.name + ' → ' + move.to.join(' + '))], tight:false}];
  });
  return {cand, recs, message};
}
function waitFor(guests, table) {
  const groups = bridge.walk(REAL, snapshot, SV, guests, REAL ? snapshot?.reservations : simRows(), SIM_PLAN, SIM_LINKS);
  const group = table ? groups.find(item => item.numbers.includes(table.num)) : groups[0];
  const tables = (group?.numbers ?? []).map(n => tByName('T' + n)).filter(Boolean);
  return tables.length ? {at:NOW, tb:tables[0], tables, label:tables.map(t => t.name).join(' + ')} : null;
}
