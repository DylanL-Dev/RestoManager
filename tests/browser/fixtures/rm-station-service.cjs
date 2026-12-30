'use strict';
// LF366 — service fictif d'un poste employé : vraie page employee-station.html, passerelle en mémoire.
// Le contrat suit employee-optional-ranks-v1 (droits, portée, allergies) et exterior-v1 (passage). Aucune donnée réelle, aucun réseau distant.
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { ASSETS } = require('../../../scripts/build-rm366-station.cjs');
const root = path.resolve(__dirname, '../../..'), allow = new Set(ASSETS);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const ORIGIN = 'https://livefloor-employee-dev.onrender.com', API = 'https://lykoybacslvmhtzftqsf.supabase.co';
const POST = '1'.repeat(64), PAIR = '2'.repeat(64), PIN = '4826', MIN = 60000, iso = t => new Date(t).toISOString();
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ROOMS = { salle: [uuid(901), 'Salle principale'], veranda: [uuid(902), 'Véranda'], terrasse: [uuid(903), 'Terrasse'] };
const RANKS = { a: { id: 'rang-a', name: 'A', color: '#2f8f6b' }, b: { id: 'rang-b', name: 'B', color: '#c07a2b' } };
const PEOPLE = {
  lea: { displayName: 'Léa Exemple', role: 'server', rank: 'a' },
  hugo: { displayName: 'Hugo Exemple', role: 'server', rank: 'b' },
  ines: { displayName: 'Inès Exemple', role: 'host', rank: null },
};
const LABEL = { server: 'Serveur', host: 'Accueil Restaurant' };

/** Un établissement fictif partagé par tous les postes d'un scénario. */
function venue({ now = Date.parse('2026-12-30T19:05:00Z') } = {}) {
  const V = { now, down: false, seq: 0, calls: [], sessions: new Map(), ranks: true, wholeService: {}, reinforce: {}, allergies: { lea: true, ines: false }, walkin: { lea: true }, locked: {}, revoked: new Set(), posts: new Set([POST]), roomStates: { terrasse: 'closed' }, projection: 'ok', escort: true, attempt: null, notifications: [], gate: null };
  V.tables = Array.from({ length: 18 }, (_, i) => { const n = i + 1, room = n <= 10 ? 'salle' : n <= 15 ? 'veranda' : 'terrasse'; return { id: uuid(n), number: n, label: 'Table ' + n, room, seats: [2, 2, 4, 4, 6, 2, 4, 8, 2, 4][i % 10], rank: n <= 5 || n === 11 || n === 12 ? 'a' : 'b' }; });
  const book = (n, name, table, offset, guests, status = 'confirmed', extra = {}) => ({ id: uuid(100 + n), name, tables: [].concat(table).map(uuid), start: now + offset * MIN, guests, status, room: null, allergy: '', note: '', walkin: null, version: 1, claim: null, ...extra });
  V.rows = [
    book(1, 'Client Exemple 1', 1, -5, 2, 'confirmed', { room: '204', allergy: 'Fruits à coque' }), book(2, 'Client Exemple 2', 3, 10, 4, 'confirmed', { note: 'Anniversaire' }), book(3, 'Client Exemple 3', 4, -40, 3, 'seated'),
    book(4, 'Client Exemple 4', 5, -115, 6, 'seated'), book(5, 'Client Exemple 5', 7, 0, 4), book(6, 'Client Exemple 6', 8, -20, 7, 'seated', { room: '118' }), book(7, 'Client Exemple 7', 11, 45, 2), book(8, 'Client Exemple 8', 13, -30, 2, 'seated'),
  ];
  V.empty = () => { V.rows = V.rows.filter(r => r.status === 'seated'); };
  const day = iso(now).slice(0, 10), from = Date.parse(day + 'T17:00:00Z'), to = Date.parse(day + 'T22:30:00Z');
  const who = token => V.sessions.get(token);
  const scopeOf = id => {
    const p = PEOPLE[id];
    if (p.role === 'host' || (!V.ranks && V.wholeService[id])) return { kind: 'all', tables: V.tables };
    const rank = V.ranks ? V.reinforce[id] ?? p.rank : null;
    return rank ? { kind: 'mine', rank: RANKS[rank], tables: V.tables.filter(t => t.rank === rank) } : { kind: null, tables: [] };
  };
  const pos = Object.fromEntries(V.tables.map(t => { const i = V.tables.filter(x => x.room === t.room && x.number < t.number).length; return ['t-' + t.id, { room: ROOMS[t.room][0], x: 90 + (i % 5) * 150, y: Object.keys(ROOMS).indexOf(t.room) * 460 + 100 + Math.floor(i / 5) * 180, type: { 2: 'round2', 4: 'square4', 6: 'rect6', 8: 'rect8' }[t.seats], r: 0 }]; }));
  V.snapshot = token => {
    const id = who(token), p = PEOPLE[id], scope = scopeOf(id), ids = new Set(scope.tables.map(t => t.id)), scoped = scope.kind !== null, at = iso(V.now);
    const rows = V.rows.filter(r => r.status !== 'gone' && r.tables.every(t => ids.has(t))).sort((a, b) => a.start - b.start), allergies = scoped && V.allergies[id] === true;
    const can = { accompany: scoped, install: scoped, release: scoped, reassign: scoped && p.role === 'server', allergies };
    if (scoped && p.role === 'server' && V.walkin[id]) { if (!V.attempt) can.walkinExterior = true; else if (V.attempt.employee === id) can.reconcileWalkin = true; }
    const rooms = [...new Set(scope.tables.map(t => t.room))];
    const legacy = V.legacy ? { workPolicy: undefined } : {};
    return { ok: true, at, ...(V.escort ? { escort_hold: 1 } : {}), service: { day, key: 'dinner', from: iso(from), to: iso(to) },
      room_states: V.projection === 'ok' ? { day, key: 'dinner', observedAt: at, rooms: rooms.map(r => ({ room_id: ROOMS[r][0], state: V.roomStates[r] ?? 'open', active: true })) } : undefined,
      rights: { workPolicy: 1, employeeId: id, displayName: p.displayName, role: p.role, roleLabel: LABEL[p.role], rank: scope.kind === 'mine' ? scope.rank : null, scopes: scoped ? [scope.kind] : [], defaultScope: scope.kind, can, ...legacy },
      tables: scope.tables.map(t => ({ id: t.id, label: t.label, seats: t.seats, room_id: ROOMS[t.room][0], room_name: ROOMS[t.room][1] })),
      plan: V.noPlan ? null : { version: 1, rooms: rooms.map(r => ({ id: ROOMS[r][0], x: 0, y: Object.keys(ROOMS).indexOf(r) * 460, w: 800, h: 400, floor: 'pl', wins: [] })), pos: Object.fromEntries(Object.entries(pos).filter(([k]) => ids.has(k.slice(2)))), sections: [], decor: [] }, links: [],
      counts: { waiting: rows.filter(r => r.status !== 'seated').length, seated: rows.filter(r => r.status === 'seated').length },
      reservations: rows.map(r => ({ id: r.id, version: r.version, guest_name: r.name, hotel_room: r.room, party_size: r.guests, starts_at: iso(r.start), ends_at: iso(r.start + 90 * MIN), seated_at: r.status === 'seated' ? iso(r.start) : null, status: r.status, table_ids: r.tables, walkin_type: r.walkin,
        service_notes: [allergies && r.allergy ? 'ALLERGIES À VÉRIFIER : ' + r.allergy : '', r.note].filter(Boolean).join('\n'), claimed: r.claim !== null, own_claim: r.claim !== null && who(r.claim) === id })),
      notifications: V.notifications.filter(n => rows.some(r => r.id === n.reservationId)) };
  };
  const denied = { ok: false, code: 'denied' }, conflict = { ok: false, code: 'conflict' };
  V.answer = async body => {
    V.calls.push([body.operation, body.action ?? null, who(body.session) ?? null]);
    if (V.gate) await V.gate;
    if (V.down) return null;
    if (body.operation === 'pair') return body.code === PAIR ? (V.posts.add(POST), { ok: true, credential: POST }) : denied;
    if (!V.posts.has(body.post)) return denied;
    if (body.operation === 'profiles') return { ok: true, profiles: Object.entries(PEOPLE).filter(([id]) => !V.revoked.has(id)).map(([id, p]) => { const s = scopeOf(id); return { id, displayName: p.displayName, role: p.role, rankName: s.rank?.name, rankColor: s.rank?.color, locked: V.locked[id] === true }; }) };
    if (body.operation === 'open') { if (body.pin !== PIN || V.revoked.has(body.employee)) return denied; const token = String(++V.seq).padStart(64, '0'); V.sessions.set(token, body.employee); return { ok: true, session: { token } }; }
    if (body.operation === 'close') { V.sessions.delete(body.session); return { ok: true }; }
    const id = who(body.session);
    if (!id || V.revoked.has(id)) return denied;
    const view = V.snapshot(body.session), can = view.rights.can;
    if (body.operation === 'snapshot') return view;
    if (body.operation === 'reassignment') {
      const row = V.rows.find(r => r.id === body.reservation); if (!can.reassign || !row || row.version !== body.version || who(row.claim) !== id) return conflict;
      const busy = new Set(V.rows.filter(r => r !== row && r.status !== 'gone').flatMap(r => r.tables)), choices = view.tables.filter(t => t.seats >= row.guests && !busy.has(t.id) && !row.tables.includes(t.id)).map(t => ({ id: t.id, label: t.label, room: t.room_name }));
      if (!body.destination) return { ok: true, choices };
      if (!choices.some(c => c.id === body.destination)) return conflict;
      row.tables = [body.destination]; row.version++; return { ok: true };
    }
    if (body.operation === 'action') {
      const row = V.rows.find(r => r.id === body.reservation && view.reservations.some(x => x.id === r.id)), right = { 'cancel-claim': 'accompany' }[body.action] ?? body.action;
      if (!row || row.version !== body.version || can[right] !== true) return conflict;
      if (body.action === 'accompany' && row.status !== 'seated' && (!row.claim || who(row.claim) === id)) { row.claim = body.session; return { ok: true }; }
      if (body.action === 'cancel-claim' && row.claim && who(row.claim) === id) { row.claim = null; return { ok: true }; }
      if (body.action === 'install' && row.claim && who(row.claim) === id) { Object.assign(row, { claim: null, status: 'seated', start: V.now }); row.version++; return { ok: true }; }
      if (body.action === 'release' && row.status === 'seated') { row.status = 'gone'; row.version++; return { ok: true }; }
      return conflict;
    }
    if (body.operation.startsWith('walkin')) {
      if (body.operation === 'walkin-prepare' && can.walkinExterior) { V.attempt = { employee: id, command: body.command, table: body.table, guests: body.guests }; return { ok: true, outcome: 'prepared' }; }
      const a = V.attempt; if (!a || a.employee !== id) return denied;
      const install = () => { if (!a.done) { a.done = true; V.rows.push(book(V.rows.length + 50, 'Client de passage', Number(a.table.slice(-3)), 0, a.guests, 'seated', { walkin: 'exterior', start: V.now })); } };
      if (body.operation === 'walkin-exterior') { if (V.walkinSilent) return null; install(); return { ok: true, outcome: 'installed', employee: id, command: a.command, proof: 'a'.repeat(64) }; }
      if (body.operation === 'walkin-reconcile') { install(); return { ok: true, outcome: 'installed', command: a.command }; }
      if (['walkin-ack', 'walkin-auto-ack'].includes(body.operation)) { V.attempt = null; return { ok: true }; }
    }
    return denied;
  };
  return V;
}

let local = '';
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (req.method !== 'GET' || !allow.has(file)) return res.writeHead(404).end(); // rien hors du paquet du poste
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(fs.readFileSync(path.join(root, file)));
});
const listen = async () => { await new Promise(r => server.listen(0, '127.0.0.1', r)); local = 'http://127.0.0.1:' + server.address().port; };

/** `ui` : valeur servie pour le drapeau de présentation ; null laisse la page telle quelle. */
async function open(browser, V, { width = 1280, height = 800, theme = 'light', ui = null, motion = 'reduce', paired = true, touch = width < 1200, search = '', broken = null, clock = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: width < 600, serviceWorkers: 'block', colorScheme: theme, reducedMotion: motion, timezoneId: 'Europe/Paris' });
  const page = await context.newPage(), errors = [], files = []; page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  if (clock) await page.clock.install({ time: V.now });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === API && url.pathname === '/functions/v1/rm-employee') { if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS }); const value = await V.answer(route.request().postDataJSON()); return value ? route.fulfill({ json: value, headers: CORS }).catch(() => {}) : route.abort().catch(() => {}); }
    if (url.origin !== ORIGIN) return route.abort();
    files.push(url.pathname);
    if (broken && url.pathname.endsWith(broken)) return route.fulfill({ status: 404 });
    const response = await route.fetch({ url: local + url.pathname + url.search });
    if (url.pathname !== '/employee-station.html' || ui === null) return route.fulfill({ response });
    const body = await response.text(), off = 'name="rm-employee-ui" content="classic"';
    assert.ok(body.includes(off), 'interface actuelle par défaut');
    return route.fulfill({ response, body: body.replace(off, `name="rm-employee-ui" content="${ui}"`) });
  });
  await context.addInitScript(([post, theme]) => { if (post && !localStorage.getItem('restomanager.employee.post')) localStorage.setItem('restomanager.employee.post', post); localStorage.setItem('restomanager.employee.theme', theme); }, [paired ? POST : null, theme]);
  await page.goto(ORIGIN + '/employee-station.html' + search);
  return { page, context, files, errors, done: async () => { assert.deepEqual(errors, []); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
async function pin(page) { await page.locator('[data-rmemp-action="pin-digit"]').first().waitFor(); for (const digit of PIN) await page.keyboard.press(digit); }
async function login(page, name) { await page.getByRole('button', { name: new RegExp(name) }).first().click(); await pin(page); await page.locator('[data-rmemp-action="lock"]').first().waitFor(); }
module.exports = { venue, open, login, pin, listen, server, PAIR, PIN, PEOPLE, uuid };
