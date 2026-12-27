'use strict';
// RM-ADD-CLIENT-UX — raccord : drapeau livré OFF, versions exactes, client partagé, garde de compte.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const load = f => import(pathToFileURL(path.join(root, f)).href);
const files = fs.readdirSync(path.join(root, 'ui/add-client'));

test('RM-ADD-CLIENT raccord: shipped OFF, DEV channel only, no URL activation', async () => {
  const html = read('v3-connected.html');
  assert.deepEqual(html.match(/<meta name="restomanager-add-client"[^>]*>/g), ['<meta name="restomanager-add-client" content="off">']);
  const { addClientEnabled, approvedByPage, RM_ADD_CLIENT_DEFAULT } = await load('ui/add-client/add-client-entry.mjs');
  assert.equal(RM_ADD_CLIENT_DEFAULT, false);
  const page = metas => ({ querySelector: s => { const n = s.match(/name="([^"]+)"/)[1]; return n in metas ? { content: metas[n] } : null; } });
  const flag = (channel, value) => approvedByPage(page({ 'restomanager-channel': channel, 'restomanager-add-client': value }));
  assert.deepEqual([flag('dev', 'on'), flag('dev', 'off'), flag('main', 'on'), flag('dev', 'ON'), approvedByPage(page({}))], [true, false, false, false, false]);
  assert.equal(addClientEnabled({ location: { href: 'https://x.test/?ajout=nouveau' } }), false);
});

test('RM-ADD-CLIENT raccord: one version everywhere, all of it cached by the DEV worker', () => {
  const html = read('v3-connected.html'), worker = read('sw.js');
  assert.match(html, /<script type="module" src="ui\/add-client\/add-client-entry\.mjs\?v=rmac3"><\/script>/);
  for (const file of files) {
    assert.ok(worker.includes(`"ui/add-client/${file}?v=rmac3"`), file);
    if (file.endsWith('.css')) continue;
    for (const [, name, version] of read('ui/add-client/' + file).matchAll(/'\.\/([\w-]+\.(?:mjs|css))(\?v=[\w-]+)?'/g)) { assert.ok(files.includes(name), name); assert.equal(version, '?v=rmac3', file + ' → ' + name); }
  }
  assert.match(worker, /const CACHE='restomanager-shell-[^']*-rmac3-/, 'nouveau cache : aucune version mélangée');
});

test('RM-ADD-CLIENT raccord: the guard wraps the very client used by booking-draft.js', () => {
  const pin = s => s.match(/import \{ ?supabase[^}]*\} from '[./]*(supabase-service-bridge\.js\?v=[^']+)'/)[1];
  assert.equal(pin(read('ui/add-client/add-client-connect.mjs')), pin(read('v3-supabase-booking.js')));
  assert.match(read('v3-supabase-booking.js'), /setupBookingDraft\(supabase,parisDateTime\)/);
  const { GUARDED } = { GUARDED: read('ui/add-client/booking-account-guard.mjs').match(/GUARDED = Object\.freeze\(\[([^\]]+)\]/)[1] };
  for (const [, name] of read('booking-draft.js').matchAll(/supabase\.rpc\('([^']+)'/g)) assert.ok(GUARDED.includes(name), name + ' doit être gardée');
  assert.ok(read('booking-draft.js').includes(read('ui/add-client/booking-account-guard.mjs').match(/PENDING_KEY = '([^']+)'/)[1]));
});

async function guarded(over = {}) {
  const { installBookingAccountGuard, PENDING_KEY } = await load('ui/add-client/booking-account-guard.mjs');
  const store = new Map(), listeners = {}, sent = [], state = { user: 'u', reply: () => ({ data: 'ok', error: null }) };
  const source = { RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: 'u' }, RestoExpressSnapshotRestaurantId: 'r', addEventListener: (n, f) => { listeners[n] = f; },
    sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) }, ...over };
  const client = { auth: { getSession: async () => ({ data: { session: state.user && { user: { id: state.user } } } }) }, rpc: async (name, args) => { sent.push([name, args?.p_action]); return state.reply(); } };
  return { source, client, state, sent, store, listeners, PENDING_KEY, guard: installBookingAccountGuard(source, client) };
}

test('RM-ADD-CLIENT guard: same account passes, others are never sent, late answers are dropped', async () => {
  const g = await guarded();
  assert.equal((await g.client.rpc('booking_draft_v3', { p_action: 'hold' })).data, 'ok');
  // Jeton changé avant l'événement : rien n'est envoyé.
  g.state.user = 'autre';
  assert.equal((await g.client.rpc('booking_draft_v3', { p_action: 'confirm' })).error.code, '42501');
  assert.equal(g.sent.length, 1);
  assert.equal((await g.client.rpc('rm384_room_states_v1', {})).data, 'ok', 'les autres RPC ne changent pas');
  // Le premier compte revient sans rechargement : la page reste révoquée.
  g.state.user = 'u';
  assert.equal((await g.client.rpc('booking_draft_v3', { p_action: 'release' })).error.code, '42501');
  assert.equal(g.guard.valid, false);

  const late = await guarded(); let answer; late.state.reply = () => new Promise(r => { answer = r; });
  const pending = late.client.rpc('booking_draft_v3', { p_action: 'confirm' });
  while (!answer) await new Promise(setImmediate);
  late.source.RestoNotificationContext = null; late.listeners['restomanager:notification-context']();
  answer({ data: { state: 'committed' }, error: null });
  const result = await pending;
  assert.deepEqual([result.data, result.error.details], [null, 'ACCOUNT_CHANGED'], 'même un succès tardif est ignoré');
});

test('RM-ADD-CLIENT guard: another venue, no session, and the pending key follows its owner', async () => {
  const venue = await guarded(); venue.source.RestoExpressSnapshotRestaurantId = 'r2';
  assert.equal((await venue.client.rpc('booking_draft_status_v1', {})).error.code, '42501');
  const out = await guarded(); out.state.user = null;
  assert.equal((await out.client.rpc('booking_draft_v3', { p_action: 'hold' })).error.code, '42501');
  const g = await guarded(); g.store.set(g.PENDING_KEY, 'cle');
  g.source.RestoNotificationContext = null; g.guard.check();
  assert.equal(g.store.has(g.PENDING_KEY), false);
  const { installBookingAccountGuard } = await load('ui/add-client/booking-account-guard.mjs');
  const again = user => installBookingAccountGuard({ ...g.source, RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: user } }, { ...g.client });
  assert.equal(again('b').reclaim(), false, 'un autre compte ne la récupère pas');
  assert.equal(again('u').reclaim(), true); assert.equal(g.store.get(g.PENDING_KEY), 'cle');
  assert.equal(again('u').reclaim(), false, 'un seul rechargement');
  for (const context of [null, { role: 'reception', restaurantId: 'r', userId: 'u' }]) assert.equal((await guarded({ RestoNotificationContext: context })).guard, null);
});
