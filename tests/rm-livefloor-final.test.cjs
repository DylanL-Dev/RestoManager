'use strict';
// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — modules Live Floor dédiés, données fictives uniquement.
// Passage : moteur RÉEL (smart-placement-engine + placement-gateway + createLiveAdapter) sur le service
// chargé fictif de 192 couverts (tests/fixtures/rm-ops-05.cjs) ; les écritures RPC sont capturées.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('../smart-placement-engine.js');
const hours = require('../reservation-engine.js');
const {createPlacementGateway} = require('../placement-gateway.js');
const {service, at, date} = require('./fixtures/rm-ops-05.cjs');

const root = path.resolve(__dirname, '..');
const M = () => import('../ui/live-floor/lf-guest-mentions.mjs');
const MUI = () => import('../ui/live-floor/lf-guest-mentions-ui.mjs');
const P = () => import('../ui/live-floor/lf-expected-panel.mjs');
const B = () => import('../ui/live-floor/lf-toolbar.mjs');
const F = () => import('../ui/live-floor/lf-passage.mjs');
const FX = () => import('./fixtures/rm-livefloor-final.fixtures.mjs');

/* ——— Informations client ——— */
test('VIP et Habitué sont indépendants et cumulables ; une seule occasion ; aucune date de naissance', async () => {
  const {normalizeMentions, toggleFlag, setOccasion, hasMentions, clearMentions} = await M();
  const {fictiveMentions: f} = await FX();
  let m = normalizeMentions(null);
  assert.equal(hasMentions(m), false);
  m = toggleFlag(m, 'vip'); assert.deepEqual([m.vip, m.regular], [true, false]);
  m = toggleFlag(m, 'regular'); assert.deepEqual([m.vip, m.regular], [true, true]);
  m = toggleFlag(m, 'vip'); assert.deepEqual([m.vip, m.regular], [false, true]);
  m = setOccasion(m, 'birthday'); assert.equal(m.occasion, 'birthday');
  m = setOccasion(m, 'wedding'); assert.equal(m.occasion, 'wedding');
  assert.equal(normalizeMentions(f.other).occasionNote, 'Fête de promotion');
  assert.equal(setOccasion(normalizeMentions(f.other), 'birthday').occasionNote, '', 'la précision ne vaut que pour Autre occasion');
  assert.equal(normalizeMentions({occasion: 'other', occasionNote: 'x'.repeat(200)}).occasionNote.length, 80);
  const withDate = normalizeMentions(f.withBirthDate);
  assert.deepEqual(Object.keys(withDate).sort(), ['occasion', 'occasionNote', 'regular', 'vip']);
  assert.equal(JSON.stringify(withDate).includes('1990'), false);
  for (const loose of [{vip: 'true'}, {vip: 1}, {regular: {}}, {occasion: 'mariage'}]) assert.equal(hasMentions(normalizeMentions(loose)), false);
  assert.equal(hasMentions(clearMentions()), false);
  assert.throws(() => toggleFlag(m, 'birthday'));
});

test('les allergies passent toujours en premier dans les badges', async () => {
  const {mentionBadges} = await M();
  const b = mentionBadges({vip: true, regular: true, occasion: 'other', occasionNote: 'Promotion'}, {allergy: 'Gluten'});
  assert.deepEqual(b.map(x => x.key), ['allergy', 'vip', 'regular', 'other']);
  assert.deepEqual(b.map(x => x.icon), ['triangle-alert', 'crown', 'star', 'party-popper']);
  assert.equal(b[0].detail, 'Gluten');
  assert.deepEqual(mentionBadges({occasion: 'birthday'}).map(x => x.icon), ['cake']);
  assert.deepEqual(mentionBadges({occasion: 'wedding'}).map(x => x.icon), ['heart']);
});

test('contrat de lecture/écriture : création, modification, suppression, absence de champ', async () => {
  const {toStorage, fromStorage, mentionsPatch, readGuestMentions, normalizeMentions} = await M();
  // Création
  assert.deepEqual(mentionsPatch(null, {vip: true}), {guest_mentions: {v: 1, vip: true, regular: false, occasion: null}});
  // Modification
  assert.deepEqual(mentionsPatch({vip: true}, {vip: true, occasion: 'other', occasionNote: 'Promo'}).guest_mentions,
    {v: 1, vip: true, regular: false, occasion: 'other', occasion_note: 'Promo'});
  // Suppression → NULL
  assert.deepEqual(mentionsPatch({regular: true}, {}), {guest_mentions: null});
  // Inchangé → aucun patch
  assert.equal(mentionsPatch({vip: true}, {vip: true, occasionNote: 'ignorée'}), null);
  // Aller-retour
  const m = normalizeMentions({vip: true, regular: true, occasion: 'birthday'});
  assert.deepEqual(fromStorage(toStorage(m)), m);
  assert.equal(fromStorage({v: 2, vip: true}).vip, false, 'version inconnue ignorée');
  // Ligne actuelle de DEV : aucun champ → aucune mention, source « none »
  assert.deepEqual(readGuestMentions({id: 1, client: 'Fictif', vip: true}).source, 'none');
  assert.equal(readGuestMentions({guestMentions: {v: 1, vip: true, regular: false, occasion: null}}).mentions.vip, true);
});

test('aucune persistance simulée : sans persistance serveur déclarée, l’écriture est refusée', async () => {
  const {createMentionsStore} = await M();
  const store = createMentionsStore();
  assert.equal(store.available, false);
  await assert.rejects(store.write({reservationId: 'x', before: null, after: {vip: true}}), {code: 'MENTIONS_NOT_PERSISTED'});
  const calls = [];
  const fake = createMentionsStore({persistence: {available: true, write: async c => { calls.push(c); return {ok: true}; }}});
  assert.deepEqual(await fake.write({reservationId: 'r1', revision: '7', before: {vip: true}, after: {vip: true}}), {ok: true, changed: false});
  await fake.write({reservationId: 'r1', revision: '7', before: null, after: {regular: true}});
  assert.deepEqual(calls, [{reservationId: 'r1', revision: '7', patch: {guest_mentions: {v: 1, vip: false, regular: true, occasion: null}}}]);
  const src = fs.readFileSync(path.join(root, 'ui/live-floor/lf-guest-mentions.mjs'), 'utf8');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie|caches\./);
});

test('rendu des badges et du champ : texte accessible, échappement, précision masquée hors Autre occasion', async () => {
  const {badgesHTML, planMarksHTML, mentionsFieldsetHTML} = await MUI();
  const html = badgesHTML({vip: true, occasion: 'other', occasionNote: '<b>x</b>'}, {allergy: 'Lait', compact: true});
  assert.ok(html.indexOf('data-mention="allergy"') < html.indexOf('data-mention="vip"'));
  assert.match(html, /Allergies : Lait/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>x/);
  const marks = planMarksHTML({vip: true, regular: true, occasion: 'birthday'}, {allergy: 'Œuf'});
  assert.match(marks, /role="img" aria-label="Allergies, VIP, Habitué, Anniversaire"/);
  assert.match(marks, /\+2/);
  const field = mentionsFieldsetHTML({regular: true});
  assert.match(field, /data-mention-flag="vip"[^>]*aria-pressed="false"/);
  assert.match(field, /data-mention-flag="regular"[^>]*aria-pressed="true"/);
  assert.match(field, /class="lfx-occ-note"[^>]* hidden/);
  assert.doesNotMatch(field, /type="date"|naissance"/i);
  assert.match(mentionsFieldsetHTML({occasion: 'other'}), /class="lfx-occ-note" for="lfx-m-note">/);
});

/* ——— Panneau Réservations attendues ——— */
test('panneau : attendues séparées des clients sans réservation, alertes, rangs et prévisions conservés', async () => {
  const {splitArrivals, expectedPanelHTML} = await P();
  const {busyRows, NOW, ORIGIN, ranks} = await FX();
  const rows = busyRows();
  const all = splitArrivals(rows, {now: NOW});
  assert.ok(all.expected.every(r => !r.walk && r.status !== 'seated'));
  assert.ok(all.walkIns.every(r => r.walk));
  assert.equal(all.walkIns.length, 7);
  assert.equal(all.expected[0].alert.key, 'waiting', 'arrivé sans table en tête');
  assert.equal(all.expected[1].alert.key, 'late');
  assert.equal(all.walkIns[0].status, 'waiting', 'passage en attente avant les installés');
  const html = expectedPanelHTML(all, {origin: ORIGIN, canWelcome: true});
  assert.match(html, /Réservations attendues/);
  assert.match(html, /Clients sans réservation/);
  assert.match(html, /T12 libérée vers 21:10/);
  assert.match(html, /Rang A · Lina/);
  // La commande est autonome : avant la première liste, jamais dans une fiche.
  const welcome = html.indexOf('data-lfx-welcome');
  assert.ok(welcome > 0 && welcome < html.indexOf('data-list="expected"'));
  assert.equal((html.match(/data-lfx-welcome/g) || []).length, 1);
  assert.match(html, /Accueillir un client sans réservation/);
  assert.match(html, /data-lucide-name="user-plus"/);
  // Droits : sans droit, la commande est désactivée avec sa raison ; les listes restent visibles.
  const denied = expectedPanelHTML(all, {origin: ORIGIN, canWelcome: false, welcomeReason: 'Réservé au responsable.'});
  assert.match(denied, /data-lfx-welcome disabled/);
  assert.match(denied, /Réservé au responsable\./);
  // Mon rang : tables du rang + arrivées sans table.
  const mine = splitArrivals(rows, {now: NOW, scope: 'mine', rankTables: ranks.B.tables});
  assert.ok(mine.expected.every(r => !r.table || r.table.some(t => ranks.B.tables.has(t))));
  assert.ok(mine.expected.some(r => !r.table));
  assert.ok(mine.expected.length < all.expected.length);
});

/* ——— Barre plein écran ——— */
test('barre : disposition par support, recherche centrée, zoom borné, contrôles', async () => {
  const {toolbarLayout, toolbarHTML, clampZoom, searchFloor} = await B();
  const {tables, busyRows, rooms} = await FX();
  assert.deepEqual([[390, 844], [844, 390], [768, 1024], [834, 1194], [1024, 768], [1280, 800], [1440, 900]].map(([w, h]) => toolbarLayout(w, h)),
    ['phone-portrait', 'phone-landscape', 'tablet-portrait', 'tablet-portrait', 'tablet-landscape', 'desktop', 'desktop']);
  assert.equal(clampZoom(9), 3); assert.equal(clampZoom(0.1), 0.5); assert.equal(clampZoom(1.3), 1.25);
  const html = toolbarHTML({layout: 'desktop', rooms, room: 'salon', view: 'plan', zoom: 3, canWelcome: true});
  assert.match(html, /class="lfx-bar-center" role="search"/);
  assert.match(html, /<option value="salon" selected>Salon/);
  assert.match(html, /data-lfx-view="plan" aria-pressed="true"/);
  assert.match(html, /data-lfx-zoom="1" aria-label="Zoom avant" disabled/);
  assert.match(toolbarHTML({layout: 'phone-landscape'}), /data-lfx-search-open/);
  assert.doesNotMatch(toolbarHTML({layout: 'phone-landscape', query: 'T4'}), /data-lfx-search-open/);
  const rows = busyRows();
  assert.deepEqual(searchFloor('t12', {tables, rows}).tables, ['T12']);
  assert.deepEqual(searchFloor('  12 ', {tables, rows}).tables, ['T12']);
  const byName = searchFloor('allergique vip', {tables, rows});
  assert.deepEqual(byName.tables, ['T3']);
  assert.equal(searchFloor('BERENICE', {tables, rows}).rows.length > 0, true, 'recherche sans accents');
  assert.deepEqual(searchFloor('', {tables, rows}), {query: '', tables: [], rows: []});
});

/* ——— Passage dans Live Floor, moteur réel ——— */
async function engineSetup({clock = at('20:45'), role = 'fb_admin', onRefresh = () => {}} = {}) {
  const {createLiveAdapter} = await import('../placement-express-adapter.mjs');
  const {passageService} = await import('../service-v3-express-data.mjs');
  const fixture = service();
  assert.equal(fixture.fixture.covers, 192, 'service chargé fictif');
  const plan = fixture.tables.filter(t => t.active && fixture.rooms.find(r => r.id === t.roomId).active !== false);
  const state = {...fixture, clock, now: {date, time: '20:45'}, fresh: true, tables: plan, tablePlan: plan, scope: 'synthetic', revision: '1',
    catalogInactive: fixture.tables.filter(t => !plan.includes(t)).map(t => ({...t, active: false}))};
  state.passageService = passageService(hours, clock, () => ({dinner: {enabled: true, start: '18:00', end: '23:59'}}));
  const writes = [];
  const gateway = createPlacementGateway({engine, getState: () => state, now: () => clock, expressOnly: true, getRole: async () => role,
    refresh: async () => onRefresh(state), passageOpen: () => Boolean(state.passageService), tableId: String,
    rpc: async (...args) => { writes.push(args); return {status: 'seated', reservation_id: 'fictif-' + writes.length}; },
    serverFeatures: () => ({expressService: true, expressServiceV2: true, expressInstalled: true, expressOperations: true})});
  return {state, writes, adapter: createLiveAdapter({read: () => state, source: {}, placement: gateway})};
}
function viewStub() {
  const ctx = {room: 'salon', zoom: 1.75, panX: -120, panY: 40, fullscreen: true}, log = [];
  return {ctx, log, get: () => ({...ctx}), set: v => { log.push(v); Object.assign(ctx, v); }};
}

test('Passage : aucune bascule Coup de feu ni moteur dupliqué, aucune donnée locale', () => {
  for (const f of fs.readdirSync(path.join(root, 'ui/live-floor'))) {
    const src = fs.readFileSync(path.join(root, 'ui/live-floor', f), 'utf8');
    assert.doesNotMatch(src, /RestoExpressFloor|showExpress|rm-coupdefeu|RestoSmartPlacement|smart-placement-engine|createPlacementGateway/, f);
    assert.doesNotMatch(src, /createClient|from\(.supabase|fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/, f);
  }
});

test('Passage : parcours complet avec le moteur réel, plan et contexte de vue conservés', async () => {
  const {createPassageFlow} = await F();
  const {state, writes, adapter} = await engineSetup();
  const view = viewStub(); let syncs = 0;
  const flow = createPassageFlow({adapter, read: () => state, view, rights: {canWelcome: true, scope: 'all'}, synchronize: async () => { syncs++; view.ctx.zoom = 1; view.ctx.room = 'all'; }});
  assert.equal(flow.open().step, 'guests');
  const chosen = flow.setGuests(4);
  assert.equal(chosen.availability.status, 'now');
  assert.ok(chosen.options.length > 0);
  assert.ok(chosen.options.every(o => o.roomId === 'salon'), 'options limitées à la salle affichée');
  // Chaque option proposée est validée par l'aperçu moteur (capacité réelle).
  for (const o of chosen.options) assert.equal(adapter.previewWalk(state, 4, o.numbers).ok, true, o.label);
  flow.setName('Passage fictif'); flow.setMentions({vip: true});
  const done = await flow.confirm();
  assert.equal(done.step, 'done', JSON.stringify(done));
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'express_named_walkin_v1', 'API Passage existante, sans nouveau RPC');
  assert.equal(writes[0][1].p_name, 'Passage fictif');
  assert.equal(writes[0][1].p_guests, 4);
  assert.equal(done.result.reservationId, 'fictif-1');
  assert.equal(syncs, 1);
  assert.deepEqual(view.ctx, {room: 'salon', zoom: 1.75, panX: -120, panY: 40, fullscreen: true}, 'salle, zoom, cadrage, plein écran restaurés après synchro');
  assert.equal(done.mentionsPending, true, 'mentions non enregistrées sans champ serveur');
  assert.equal(done.mentionsSaved, false);
});

test('Passage : annulation sans écriture, contexte restauré', async () => {
  const {createPassageFlow} = await F();
  const {state, writes, adapter} = await engineSetup();
  const view = viewStub();
  const flow = createPassageFlow({adapter, read: () => state, view, rights: {canWelcome: true}});
  flow.open(); flow.setGuests(2); view.ctx.zoom = 2.5; view.ctx.fullscreen = false;
  assert.equal(flow.cancel().step, 'closed');
  assert.deepEqual(writes, []);
  assert.equal(view.ctx.zoom, 1.75); assert.equal(view.ctx.fullscreen, true);
});

test('Passage : aucune installation sans capacité réelle (table prise entre aperçu et validation)', async () => {
  const {createPassageFlow} = await F();
  const {state, writes, adapter} = await engineSetup();
  const view = viewStub();
  const flow = createPassageFlow({adapter, read: () => state, view, rights: {canWelcome: true}});
  flow.open();
  const s = flow.setGuests(4);
  const target = s.options.find(o => o.key === s.choice);
  for (const n of target.numbers) state.reservations.push({id: 'collision-' + n, status: 'seated', date, time: '20:40', tables: [n], guests: 4, duration: 90, walkIn: true});
  const r = await flow.confirm();
  assert.equal(r.step, 'error'); assert.equal(r.error, 'STALE');
  assert.deepEqual(writes, []);
  assert.ok(!r.options.some(o => o.key === target.key), 'la table prise n’est plus proposée');
});

test('Passage : droits de rang, poste non autorisé et changement de poste', async () => {
  const {createPassageFlow} = await F();
  const {state, writes, adapter} = await engineSetup();
  // Sans droit serveur : refus, aucune lecture d'options.
  const denied = createPassageFlow({adapter, read: () => state, view: viewStub(), rights: {canWelcome: false}});
  assert.equal(denied.open().step, 'denied');
  // Mon rang : uniquement les tables du rang.
  const view = viewStub(); view.ctx.room = 'all';
  const rank = new Set(['T9', 'T10', 'T11', 'T12']);
  const mine = createPassageFlow({adapter, read: () => state, view, rights: {canWelcome: true, scope: 'mine', rankTables: rank}});
  mine.open();
  const s = mine.setGuests(2);
  assert.ok(s.options.length > 0 && s.options.every(o => o.numbers.every(n => rank.has('T' + n))), JSON.stringify(s.options.map(o => o.key)));
  // Le rôle serveur réel reste contrôlé par la passerelle (FORBIDDEN), sans écriture.
  const server = await engineSetup({role: 'employee'});
  const f2 = createPassageFlow({adapter: server.adapter, read: () => server.state, view: viewStub(), rights: {canWelcome: true}});
  f2.open(); f2.setGuests(2);
  const r2 = await f2.confirm();
  assert.equal(r2.error, 'FORBIDDEN'); assert.deepEqual(server.writes, []);
  // Changement de poste pendant la saisie : abandon sans écriture.
  let station = 'poste-1';
  const f3 = createPassageFlow({adapter, read: () => state, view: viewStub(), rights: {canWelcome: true}, scopeKey: () => station});
  f3.open(); f3.setGuests(2); station = 'poste-2';
  const r3 = await f3.confirm();
  assert.equal(r3.error, 'SCOPE_CHANGED'); assert.equal(r3.step, 'closed');
  assert.deepEqual(writes, []);
});

test('Passage : service fermé pendant la relecture et données périmées', async () => {
  const {createPassageFlow} = await F();
  const closing = await engineSetup({onRefresh: st => { st.passageService = null; }});
  const flow = createPassageFlow({adapter: closing.adapter, read: () => closing.state, view: viewStub(), rights: {canWelcome: true}});
  flow.open(); flow.setGuests(2);
  const r = await flow.confirm();
  assert.equal(r.error, 'OUT_OF_SERVICE'); assert.deepEqual(closing.writes, []);
  const stale = await engineSetup();
  stale.state.fresh = false;
  const f2 = createPassageFlow({adapter: stale.adapter, read: () => stale.state, view: viewStub(), rights: {canWelcome: true}});
  f2.open();
  const s = f2.setGuests(2);
  assert.equal(s.availability.status, 'unavailable'); assert.deepEqual(s.options, []);
  assert.equal((await f2.confirm()).step, 'choose', 'rien à confirmer sans option');
  assert.deepEqual(stale.writes, []);
});

test('Passage : fiche rendue dans Live Floor, libellés et icône UserPlus', async () => {
  const {passageSheetHTML} = await F();
  const html = passageSheetHTML({step: 'choose', guests: 4, availability: {status: 'now'}, message: 'Table compatible disponible maintenant.',
    options: [{key: '9', numbers: [9], label: 'T9', capacity: 4, moves: 0, recommended: true}], choice: '9', name: '', mentions: {vip: true}},
  {mentionsNote: 'Informations client non enregistrables : champ serveur en attente de migration.'});
  assert.match(html, /role="dialog" aria-modal="true"/);
  assert.match(html, /Accueillir un client sans réservation/);
  assert.match(html, /data-lucide-name="user-plus"/);
  assert.match(html, /data-lfx-guests="4" aria-pressed="true"/);
  assert.match(html, /T9<\/span><span class="lfx-opt-m">4 places · conseillée/);
  assert.match(html, /en attente de migration/);
  assert.equal(passageSheetHTML({step: 'closed'}), '');
});

test('écriture privée : révision réelle des mentions distincte de celle du service, sans valeur supposée ni repli public', async () => {
  const {privateMentionsWriteArgs,createMentionsStore}=await M();
  const patch={guest_mentions:{v:1,vip:true,regular:false,occasion:null}};
  const snapshot={fresh:true,revision:'9',reservations:[{id:'r1',guestMentions:null,guestMentionsRevision:4}]};
  const input={reservationId:'r1',revision:'9',mentionsRevision:4,patch};
  assert.deepEqual(privateMentionsWriteArgs(input,snapshot),{p_id:'r1',p_revision:4,p_mentions:patch.guest_mentions});
  for(const bad of [{...input,mentionsRevision:undefined},{...input,mentionsRevision:0},{...input,reservationId:'outside'},{...input,revision:'8'}])
    assert.throws(()=>privateMentionsWriteArgs(bad,snapshot),{code:'40001'});
  assert.throws(()=>privateMentionsWriteArgs(input,{...snapshot,fresh:false}),{code:'40001'});
  assert.throws(()=>privateMentionsWriteArgs(input,{...snapshot,reservations:[{id:'r1',guestMentionsRevision:4}]}),{code:'40001'});
  const calls=[];
  const store=createMentionsStore({persistence:{available:true,write:async args=>calls.push(privateMentionsWriteArgs(args,snapshot))}});
  await store.write({reservationId:'r1',revision:'9',mentionsRevision:4,before:null,after:{vip:true}});
  assert.deepEqual(calls,[{p_id:'r1',p_revision:4,p_mentions:patch.guest_mentions}]);
});

test('Passage : les mentions ne sont enregistrées que sur une nouvelle ligne fraîche et encore vide', async()=>{
 const {createPassageFlow}=await F();
 const {createMentionsStore,privateMentionsWriteArgs}=await M();
 for(const initial of [0,2,undefined]){
  const {state,writes,adapter}=await engineSetup();
  const calls=[];
  const store=createMentionsStore({persistence:{available:true,write:async args=>calls.push(privateMentionsWriteArgs(args,state))}});
  const flow=createPassageFlow({adapter,read:()=>state,view:viewStub(),rights:{canWelcome:true,scope:'all'},mentionsStore:store,
   synchronize:async()=>{
    if(!state.reservations.some(r=>r.id==='fictif-1')){
     state.reservations.push({id:'fictif-1',status:'seated',guestMentions:initial===2?{v:1,vip:false,regular:true,occasion:null}:null,guestMentionsRevision:initial});
     state.revision='2';
    }
   }});
  flow.open();flow.setGuests(4);flow.setMentions({vip:true});
  const done=await flow.confirm();
  assert.equal(done.step,'done');
  assert.equal(writes.length,1,'une seule installation, même si les mentions sont indisponibles');
  assert.equal(done.mentionsSaved,initial===0);
  assert.equal(done.mentionsPending,initial!==0);
  assert.equal(calls.length,initial===0?1:0);
  if(initial===0)assert.equal(calls[0].p_revision,0);
 }
});
