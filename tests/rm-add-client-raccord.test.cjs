'use strict';
// RM-ADD-CLIENT-UX — raccord : drapeau DEV activé, versions exactes, client partagé, garde de compte.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const load = f => import(pathToFileURL(path.join(root, f)).href);
const files = fs.readdirSync(path.join(root, 'ui/add-client'));

test('RM-ADD-CLIENT raccord: shipped ON, DEV channel only, no URL activation', async () => {
  const html = read('v3-connected.html');
  assert.deepEqual(html.match(/<meta name="restomanager-add-client"[^>]*>/g), ['<meta name="restomanager-add-client" content="on">']);
  const { addClientEnabled, approvedByPage, RM_ADD_CLIENT_DEFAULT } = await load('ui/add-client/add-client-entry.mjs');
  assert.equal(RM_ADD_CLIENT_DEFAULT, false);
  const page = metas => ({ querySelector: s => { const n = s.match(/name="([^"]+)"/)[1]; return n in metas ? { content: metas[n] } : null; } });
  const flag = (channel, value) => approvedByPage(page({ 'restomanager-channel': channel, 'restomanager-add-client': value }));
  assert.deepEqual([flag('dev', 'on'), flag('dev', 'off'), flag('main', 'on'), flag('dev', 'ON'), approvedByPage(page({}))], [true, false, false, false, false]);
  assert.equal(addClientEnabled({ location: { href: 'https://x.test/?ajout=nouveau' } }), false);
});

test('RM-ADD-CLIENT raccord: one version everywhere, all of it cached by the DEV worker', () => {
  const html = read('v3-connected.html'), worker = read('sw.js');
  assert.match(html, /<script type="module" src="ui\/add-client\/add-client-entry\.mjs\?v=rmac7"><\/script>/);
  for (const file of files) {
    assert.ok(worker.includes(`"ui/add-client/${file}?v=rmac7"`), file);
    if (file.endsWith('.css')) continue;
    for (const [, name, version] of read('ui/add-client/' + file).matchAll(/'\.\/([\w-]+\.(?:mjs|css))(\?v=[\w-]+)?'/g)) { assert.ok(files.includes(name), name); assert.equal(version, '?v=rmac7', file + ' → ' + name); }
  }
  assert.match(worker, /const CACHE='restomanager-shell-[^']*-rmac7-/, 'nouveau cache : aucune version mélangée');
});

test('RM-ADD-CLIENT raccord: the guard wraps the very client used by booking-draft.js', () => {
  const pin = s => s.match(/import \{ ?supabase[^}]*\} from '[./]*(supabase-service-bridge\.js\?v=[^']+)'/)[1];
  assert.equal(pin(read('ui/add-client/add-client-connect.mjs')), pin(read('v3-supabase-booking.js')));
  assert.match(read('v3-supabase-booking.js'), /setupBookingDraft\(supabase,parisDateTime\)/);
  const { GUARDED } = { GUARDED: read('ui/add-client/booking-account-guard.mjs').match(/GUARDED = Object\.freeze\(\[([^\]]+)\]/)[1] };
  for (const [, name] of read('booking-draft.js').matchAll(/supabase\.rpc\('([^']+)'/g)) assert.ok(GUARDED.includes(name), name + ' doit être gardée');
  assert.ok(read('booking-draft.js').includes(read('ui/add-client/add-client-entry.mjs').match(/PENDING_KEY = '([^']+)'/)[1]));
});

async function guarded(over = {}) {
  const { installBookingAccountGuard, PENDING_KEY } = await load('ui/add-client/booking-account-guard.mjs');
  const store = new Map(), local = new Map(), listeners = {}, sent = [], state = { user: 'u', reply: () => ({ data: 'ok', error: null }) };
  const source = { RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: 'u' }, RestoExpressSnapshotRestaurantId: 'r', addEventListener: (n, f) => { listeners[n] = f; },
    sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } },
    localStorage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k), key: i => [...local.keys()][i] ?? null, get length() { return local.size; } },
    setTimeout: f => setImmediate(f), setInterval: () => 0, RestoBookingDraft: { recoveryState: () => state.recovery ?? null }, ...over };
  const client = { auth: { getSession: async () => ({ data: { session: state.user && { user: { id: state.user } } } }) }, rpc: async (name, args) => { sent.push([name, args?.p_action, args?.p_key]); return state.reply(); } };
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

test('RM-ADD-CLIENT guard: another venue, no session, no guard outside Restaurant', async () => {
  const venue = await guarded(); venue.source.RestoExpressSnapshotRestaurantId = 'r2';
  assert.equal((await venue.client.rpc('booking_draft_status_v1', {})).error.code, '42501');
  const out = await guarded(); out.state.user = null;
  assert.equal((await out.client.rpc('booking_draft_v3', { p_action: 'hold' })).error.code, '42501');
  for (const context of [null, { role: 'reception', restaurantId: 'r', userId: 'u' }]) assert.equal((await guarded({ RestoNotificationContext: context })).guard, null);
});

const entry = (key, phase = 'confirming') => JSON.stringify({ key, phase });
const tick = () => new Promise(r => setTimeout(r, 5));
const reopen = async (g, user, state = {}) => {
  const { installBookingAccountGuard } = await load('ui/add-client/booking-account-guard.mjs');
  const sent = [], client = { auth: { getSession: async () => ({ data: { session: { user: { id: user } } } }) }, rpc: async (name, args) => { sent.push([name, args.p_action, args.p_key]); return state.reply(name, args); } };
  return { sent, client, guard: installBookingAccountGuard({ ...g.source, RestoBookingDraft: undefined, RestoNotificationContext: { role: 'fb_admin', restaurantId: 'r', userId: user } }, client) };
};

test('RM-ADD-CLIENT receipts: tied to the account before sending, invisible to others, resolved once by the owner', async () => {
  const g = await guarded(); g.state.recovery = 'confirming'; g.store.set(g.PENDING_KEY, entry('k1'));
  let answer; g.state.reply = () => new Promise(r => { answer = r; });
  void g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k1' });
  assert.equal(g.store.has(g.PENDING_KEY), false, 'rattachée dans le même tour, avant tout envoi'); assert.equal(g.sent.length, 0);
  while (!answer) await new Promise(setImmediate);
  // Rechargement brutal : aucun événement, aucune réponse.
  const b = await reopen(g, 'b', { reply: () => assert.fail('rien ne part sous B') });
  assert.equal(b.guard.waiting, false); assert.equal(await b.guard.resolve(), null); assert.deepEqual(b.sent, []);
  const state = { reply: () => ({ data: { state: 'committed' }, error: null }) }, a = await reopen(g, 'u', state);
  assert.equal((await a.client.rpc('booking_draft_v3', { p_action: 'hold', p_key: 'k2' })).error.code, 'RESULT_UNKNOWN'); assert.deepEqual(a.sent, []);
  assert.equal(await a.guard.resolve(), 'committed'); assert.deepEqual(a.sent.map(c => c[0]), ['booking_draft_status_v1']);
  assert.equal(a.guard.waiting, true, 'gardé jusqu’à la prise de connaissance'); a.guard.acknowledge(); assert.equal(g.store.size, 0);
});

test('RM-ADD-CLIENT receipts: a transfer never overwrites and never loses the original', async () => {
  const g = await guarded(); g.state.recovery = 'confirming';
  for (const key of ['k1', 'k2']) { g.store.set(g.PENDING_KEY, entry(key)); await g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: key }); await tick(); }
  assert.equal(g.store.size, 2, 'un reçu par confirmation');
  // Stockage plein, ou écriture sans effet : l'entrée d'origine reste en place.
  for (const setItem of [() => { throw Error('quota'); }, () => {}]) {
    const store = new Map(), full = await guarded({ sessionStorage: { getItem: k => store.get(k) ?? null, setItem, removeItem: k => store.delete(k), key: () => null, length: 0 } });
    store.set(full.PENDING_KEY, entry('k3')); full.state.recovery = 'confirming';
    await full.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k3' }); await tick();
    assert.equal(store.get(full.PENDING_KEY), entry('k3'));
  }
  // Issue connue dans la page : soldé. Compte changé : jamais soldé.
  g.state.recovery = null; await g.client.rpc('booking_draft_status_v1', { p_key: 'k2' }); await tick(); assert.equal(g.store.size, 0);
  const gone = await guarded(); gone.store.set(gone.PENDING_KEY, entry('k4')); gone.state.user = 'autre';
  await gone.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k4' }); await tick(); assert.equal(gone.store.size, 1); assert.equal(gone.sent.length, 0);
});

test('RM-ADD-CLIENT receipts: unknown stays, pending is released, orphan entry is set aside without loss', async () => {
  const g = await guarded(); g.state.recovery = 'confirming'; g.store.set(g.PENDING_KEY, entry('k1')); await g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k1' });
  const state = { reply: () => ({ data: null, error: Error('réseau') }) }, a = await reopen(g, 'u', state);
  assert.equal(await a.guard.resolve(), 'unknown'); assert.equal(a.guard.waiting, true);
  state.reply = (name, args) => ({ data: { state: args.p_action === 'release' ? 'released' : 'pending' }, error: null });
  assert.equal(await a.guard.resolve(), 'none'); assert.equal(a.guard.waiting, false);
  const { quarantine } = await load('ui/add-client/add-client-entry.mjs'); let o;
  for (const key of ['o1', 'o2']) { g.store.set(g.PENDING_KEY, entry(key)); o = quarantine(g.source); assert.equal(o.inPlace, false); }
  assert.equal(g.store.has(g.PENDING_KEY), false); assert.match([...g.store.values()].join(), /o1[^]*o2/); assert.deepEqual([o.owns('o1'), o.owns('o2'), o.owns('o3')], [true, true, false]);
  o.acknowledge('A'); const later = quarantine(g.source); assert.deepEqual([later.pending('A'), later.pending('B')], [false, true], 'chaque compte averti une fois, original gardé');
  const html = read('v3-connected.html');
  assert.ok(html.indexOf('ui/add-client/add-client-entry.mjs') < html.indexOf('src="lfcdfr2/v3-supabase-booking.js'), 'évalué avant booking-draft.js');
});

/** Stockage en panne : `throws` (quota, refus) ou écriture sans effet, pour toutes les clés ou seulement celles du lot. */
function faulty(store, mode, only = () => true) {
  const broken = { on: true };
  return { broken, sessionStorage: { getItem: k => store.get(k) ?? null, removeItem: k => store.delete(k), key: i => [...store.keys()][i] ?? null, get length() { return store.size; },
    setItem(k, v) { if (broken.on && only(k)) { if (mode === 'quota') throw Object.assign(Error('plein'), { name: 'QuotaExceededError' }); return; } store.set(k, v); } } };
}
test('RM-ADD-CLIENT receipts: no proof of the receipt, no confirmation', async () => {
  for (const mode of ['quota', 'silence']) for (const action of ['confirm', 'confirm_promised']) {
    const store = new Map(), f = faulty(store, mode, k => k.includes(':')), g = await guarded({ sessionStorage: f.sessionStorage }); g.state.recovery = 'confirming';
    store.set(g.PENDING_KEY, entry('k1'));
    const refused = await g.client.rpc('booking_draft_v3', { p_action: action, p_key: 'k1' });
    assert.deepEqual([refused.data, refused.error.code, refused.error.business, g.sent.length], [null, 'RECEIPT_UNSAVED', true, 0], mode + ' ' + action);
    assert.match(refused.error.message, /n’a pas été envoyée[^]*Contrôlez la liste/); assert.equal(store.get(g.PENDING_KEY), entry('k1'), 'original gardé');
    // La clé est la sienne : la reprise existante peut la vérifier et la libérer.
    await g.client.rpc('booking_draft_status_v1', { p_key: 'k1' }); assert.equal(g.sent.length, 1);
    f.broken.on = false; await g.client.rpc('booking_draft_v3', { p_action: action, p_key: 'k1' }); assert.equal(g.sent.length, 2, 'réessai possible');
  }
  // Aucune entrée écrite du tout : même refus.
  const none = await guarded(); assert.equal((await none.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k' })).error.code, 'RECEIPT_UNSAVED'); assert.equal(none.sent.length, 0);
});

test('RM-ADD-CLIENT receipts: no durable trace, no confirmation', async () => {
  for (const mode of ['quota', 'silence', 'absent']) {
    const local = new Map(), f = faulty(local, mode), over = mode === 'absent' ? { localStorage: undefined } : { localStorage: f.sessionStorage }, g = await guarded(over); g.state.recovery = 'confirming';
    g.store.set(g.PENDING_KEY, entry('k1'));
    const refused = await g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k1' });
    assert.deepEqual([refused.error?.code, g.sent.length, local.size], ['RECEIPT_UNSAVED', 0, 0], mode); assert.match([...g.store.values()].join(), /k1/, 'reçu gardé pour la reprise');
    if (mode === 'absent') continue;
    f.broken.on = false; await g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k1' }); assert.deepEqual([g.sent.length, local.size], [1, 1]);
  }
});

test('RM-ADD-CLIENT receipts: an unmovable orphan stays intact, unreadable and never sent', async () => {
  const { quarantine } = await load('ui/add-client/add-client-entry.mjs'), { installBookingAccountGuard } = await load('ui/add-client/booking-account-guard.mjs');
  for (const mode of ['quota', 'silence']) {
    const store = new Map(), f = faulty(store, mode), g = await guarded({ sessionStorage: f.sessionStorage }); store.set(g.PENDING_KEY, entry('k9'));
    const orphan = quarantine(g.source), sent = [], client = { auth: g.client.auth, rpc: async (n, a) => { sent.push(a.p_key); return { data: {}, error: null }; } };
    assert.deepEqual([orphan.inPlace, g.source.sessionStorage.getItem(g.PENDING_KEY), store.get(g.PENDING_KEY)], [true, null, entry('k9')], mode);
    const guard = installBookingAccountGuard(g.source, client, { orphan });
    for (const [name, args] of [['booking_draft_status_v1', {}], ['booking_draft_v3', { p_action: 'release' }], ['booking_draft_v3', { p_action: 'confirm' }]]) assert.equal((await client.rpc(name, { p_key: 'k9', ...args })).error.details, 'FOREIGN_KEY');
    assert.equal((await client.rpc('booking_draft_v3', { p_action: 'hold', p_key: 'k1' })).error.code, 'REVIEW_REQUIRED');
    guard.reviewed('orphan'); assert.equal((await client.rpc('booking_draft_v3', { p_action: 'hold', p_key: 'k1' })).error.code, 'RECEIPT_UNSAVED', 'rien tant que le stockage refuse');
    assert.deepEqual([sent, store.get(g.PENDING_KEY)], [[], entry('k9')]);
    f.broken.on = false; await client.rpc('booking_draft_v3', { p_action: 'hold', p_key: 'k1' });
    assert.deepEqual([sent, store.has(g.PENDING_KEY), orphan.owns('k9')], [['k1'], false, true], 'déplacée dès que possible, jamais perdue');
  }
});

test('RM-ADD-CLIENT receipts: a lost tab asks its own account to check, without guessing', async () => {
  const local = new Map(), localStorage = { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k), key: i => [...local.keys()][i] ?? null, get length() { return local.size; } };
  const g = await guarded({ localStorage }); g.state.recovery = 'confirming'; g.store.set(g.PENDING_KEY, entry('k1')); await g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'k1' });
  assert.equal(local.size, 1); assert.equal((await reopen(g, 'u')).guard.review, null, 'reçu présent : vérifié, pas signalé perdu');
  g.store.clear();
  assert.equal((await reopen(g, 'b')).guard.review, null, 'jamais montré à un autre compte');
  const a = await reopen(g, 'u'); assert.equal(a.guard.review, 'lost');
  assert.equal((await a.client.rpc('booking_draft_v3', { p_action: 'hold', p_key: 'k2' })).error.code, 'REVIEW_REQUIRED'); assert.deepEqual(a.sent, [], 'aucune clé rejouée');
  a.guard.reviewed('lost'); assert.deepEqual([a.guard.review, local.size], [null, 0]);
});

test('private initial mentions use same session and cannot dispatch unrelated RPC',async()=>{
 const g=await guarded();
 assert.equal((await g.guard.mentionsRpc('guest_mentions_read_v1',{p_ids:[]})).data,'ok');
 assert.equal((await g.guard.mentionsRpc('unrelated_rpc',{})).error.code,'42501');
 g.state.user='other';
 assert.equal((await g.guard.mentionsRpc('guest_mentions_write_v1',{})).error.code,'42501');
 assert.equal(g.sent.length,1);
});
test('private mentions receipt from a revoked account is discarded',async()=>{
 const g=await guarded();let answer;g.state.reply=()=>new Promise(r=>answer=r);
 const pending=g.guard.mentionsRpc('guest_mentions_write_v1',{});while(!answer)await new Promise(setImmediate);
 g.source.RestoNotificationContext=null;g.listeners['restomanager:notification-context']();
 answer({data:{revision:1},error:null});
 const r=await pending;assert.equal(r.data,null);assert.equal(r.error.code,'42501');
});

test('private initial mentions reuse existing DEV-only flag; browser fixture stays loopback-only',()=>{
 const connect=read('ui/add-client/add-client-connect.mjs');
 assert.match(connect,/RM393_MENTIONS_RACCORD\?createBookingMentionsPort/);
 assert.match(connect,/if\(mounted&&mentions\)void mentions\.probe/);
 const fixture=read('tests/supabase/browser-tests.cjs');
 assert.match(fixture,/if\(addClientQA&&pathname==='\/service-rooms\/placement-scope\.mjs'\)/);
 assert.match(fixture,/assert\.equal\(new URL\(appUrl\)\.hostname,'127\.0\.0\.1'\)/);
 assert.match(fixture,/const exact='export const RM393_MENTIONS_RACCORD=activateDevRelease\(true\);'/);
});

test('confirmation visible puis rechargement immédiat : solder le seul reçu connu sans attendre les minuteries', async () => {
  const g = await guarded({ setTimeout: () => 0, setInterval: () => 0 });
  const foreign = g.PENDING_KEY + ':["r","a"]:foreign';
  g.store.set(foreign, entry('foreign'));
  g.state.recovery = 'confirming'; g.store.set(g.PENDING_KEY, entry('own'));
  await g.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'own' });
  assert.equal(g.store.size, 2);
  // Aucune conclusion, même si quelqu'un appelle le raccord: reçu conservé.
  g.guard.settleKnown(); assert.equal(g.store.size, 2);
  g.state.recovery = null;
  g.guard.settleKnown(); // callback synchrone avant confirmation visible
  assert.deepEqual([...g.store.keys()], [foreign], 'seul le reçu de cette page déjà connu se solde');
  assert.equal(g.sent.length, 1, 'aucune nouvelle RPC');
  const gone = await guarded({ setTimeout: () => 0, setInterval: () => 0 });
  gone.state.recovery = 'confirming'; gone.store.set(gone.PENDING_KEY, entry('late'));
  await gone.client.rpc('booking_draft_v3', { p_action: 'confirm', p_key: 'late' });
  gone.source.RestoNotificationContext = null; gone.state.recovery = null;
  gone.guard.settleKnown(); assert.equal(gone.store.size, 1, 'compte révoqué : reçu conservé');
  assert.match(read('ui/add-client/add-client-connect.mjs'), /onSaved: \(\) => \{ guard\.settleKnown\(\); source\.RestoScreens\.markBookingSaved/);
});
