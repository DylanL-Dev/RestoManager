'use strict';
// LF391 — règles du nouvel espace Réception hors navigateur : choix de l'écran, demandes, contrats, confirmation.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..'), read = file => fs.readFileSync(path.join(root, file), 'utf8'), load = file => import(pathToFileURL(path.join(root, file)).href);
const FILES = fs.readdirSync(path.join(root, 'ui/reception-desk')), bare = code => code.replace(/^\s*(\/\/|\/?\*).*$/gm, '');
const draft = over => ({ type: 'hotel', name: '', room: '12', guests: 2, date: '2032-11-08', time: '20:00', allergies: '', notes: '', ...over });

test('choix de l’écran : balise DEV seulement, repli par adresse, dépôt DEV activé', async () => {
  const { receptionDeskRequested } = await load('ui/reception-desk/desk-host.mjs');
  const page = (channel, flag, search = '') => ({ location: { href: 'https://dev.livefloor.fr/' + search }, document: { querySelector: s => ({ 'meta[name="restomanager-channel"]': { content: channel }, 'meta[name="restomanager-reception-desk"]': flag && { content: flag } })[s] ?? null } });
  assert.deepEqual([page('dev', 'on'), page('dev', null), page('dev', 'off'), page('main', 'on'), page('dev', null, '?reception=on'), page('dev', 'on', '?reception=historique')].map(receptionDeskRequested), [true, false, false, false, false, false]);
  // Sans raccord : aucune trace. Avec : balise éteinte, repli présent, versions exactes en cache et refus d'une version absente.
  const [html, host, worker] = ['v3-connected.html', 'ui/reception/connected.mjs', 'sw.js'].map(read), on = /reception-desk/.test(host);
  assert.equal(/reception-desk/.test(html), on); assert.equal(/reception-desk/.test(worker), on); if (!on) return;
  assert.match(html, /name="restomanager-reception-desk" content="on"/); assert.match(host, /space \?\?= mountReceptionSpace\(root, options\)/); assert.ok(worker.includes('|(?:^|-)lf391desk3|') && worker.includes('|(?:^|-)lfrecdoc1|(?:^|-)lfrecmentions1|(?:^|-)lf366resp1)$'));
  for (const file of FILES) assert.ok(worker.includes(`"ui/reception-desk/${file}?v=lf391desk3-lfrecmentions1"`), file);
});
test('demandes : chambre pour l’hôtel, nom pour un extérieur, jamais les deux', async () => {
  const { deskRequest, missingForSlots } = await load('ui/reception-desk/desk-booking.mjs');
  assert.equal(deskRequest(draft()).request.room, '12'); assert.ok(deskRequest(draft({ room: ' ' })).errors.room);
  const outside = deskRequest(draft({ type: 'exterieur', name: 'Ina', room: '12' })); assert.equal('room' in outside.request, false); assert.equal(outside.request.name, 'Ina');
  for (const name of ['', '  ', 'Anonyme', 'client extérieur']) assert.ok(deskRequest(draft({ type: 'exterieur', name })).errors.name, name);
  assert.ok(deskRequest(draft({ guests: 51 })).errors.guests); assert.ok(deskRequest(draft({ type: 'exterieur', name: 'Ina', time: '' })).errors.time);
  assert.deepEqual([missingForSlots(draft()), missingForSlots(draft({ room: '' })), missingForSlots(draft({ type: 'exterieur', room: '' })), missingForSlots(draft({ guests: 0 }))], [null, 'room', null, 'guests']);
});
test('Extérieur : reçu serveur récupéré après rechargement et isolé par compte', async () => {
  const { createTypedGateway } = await load('ui/reception-desk/desk-booking.mjs');
  const id = '39100000-0000-4000-8000-000000000010', other = '39100000-0000-4000-8000-000000000011';
  const key = '39100000-0000-4000-8000-000000000012', slots = new Map(), bookings = [];
  let lose = true, down = false, missing = false;
  const empty = { phase:'idle' };
  function rpc(account) {
    return async (name, args) => {
      if (down) return { error:{ code:'08006' } };
      if (name === 'reception_reservations_v3') return { data:[] };
      if (name === 'reception_exterior_command_v1') {
        if (missing) return { error:{ code:'PGRST202' } };
        const current = slots.get(account) ?? empty;
        if (args.p_action === 'begin' && current.phase === 'idle') {
          const pending = { phase:'pending', key:account === id ? key : other };
          slots.set(account, pending);
          return { data:{ ...pending, acquired:true } };
        }
        if (args.p_action === 'ack' && current.phase === 'confirmed' && current.key === args.p_key) {
          slots.delete(account); return { data:empty };
        }
        return { data:current };
      }
      const current = slots.get(account);
      assert.equal(name, 'reception_confirm_booking_v2');
      assert.equal(args.p_key, current.key);
      assert.equal(args.p_room, null);
      if (current.phase === 'pending') {
        slots.set(account, { phase:'confirmed', key:current.key, reservationId:id });
        bookings.push(account);
      }
      if (lose) { lose = false; return { error:{ code:'08006' } }; }
      return { data:{ ok:true, reservation:{ id, type:'exterieur' } } };
    };
  }
  const mount = account => createTypedGateway({ rpc:rpc(account), parisInstant:() => 0 });
  const request = { name:'Fictif', guests:2, date:'d', time:'t', notes:'' };
  const original = mount(id);
  await assert.rejects(original.confirm(request), { code:'TYPED_CONTRACT_MISSING' });
  await original.reservations();
  await assert.rejects(original.confirm(request), { code:'08006' });
  const reloaded = mount(id);
  await reloaded.reservations();
  assert.deepEqual(reloaded.recovery, { phase:'confirmed', key, reservationId:id });
  assert.equal(reloaded.canConfirm, false);
  await assert.rejects(reloaded.confirm(request), { code:'COMMAND_STATE_CHANGED' });
  const switched = mount(other);
  await switched.reservations();
  assert.deepEqual(switched.recovery, empty);
  assert.deepEqual(bookings, [id]);
  assert.equal((await original.confirm(request)).reservation.id, id);
  await reloaded.resolve('ack');
  down = true;
  await assert.rejects(reloaded.confirm(request), { code:'08006' });
  down = false; missing = true;
  assert.equal(await mount(id).reservations(), null);
  assert.deepEqual(bookings, [id]);
});

test('confirmation : une seule en vol, refus, coupure, accès retiré', async () => {
  const { createDeskConfirmation } = await load('ui/reception-desk/desk-booking.mjs'); let result, sent = 0, on = true;
  const f = createDeskConfirmation({ hotel: { confirm: async () => { sent++; if (result instanceof Error) throw result; return result; } }, typed: null, online: () => on });
  result = { ok: true, reservation: { id: 'r' } }; const [a] = await Promise.all([f.confirm({ type: 'hotel' }), f.confirm({ type: 'hotel' })]); assert.equal(sent, 1); assert.equal(a.phase, 'confirmed');
  result = { ok: false, state: 'fully_booked' }; assert.match((await f.confirm({ type: 'hotel' })).message, /vient d’être pris/);
  result = Object.assign(new Error('x'), { code: '08006' }); assert.equal((await f.confirm({ type: 'hotel', room: '1' })).phase, 'retry'); assert.equal(f.locked, true); result = { ok: true }; assert.equal((await f.confirm({ type: 'hotel', room: '2' })).request.room, '1', 'le réessai garde la première saisie');
  result = Object.assign(new Error('x'), { code: '42501' }); assert.equal((await f.confirm({ type: 'hotel' })).phase, 'denied'); on = false; const n = sent; await f.confirm({ type: 'hotel' }); assert.equal(sent, n);
});
test('accès par profil : jamais ouvert sans droit annoncé', async () => {
  const { profilesReady } = await load('ui/reception-desk/desk-profiles.mjs'), f = () => {};
  assert.deepEqual([null, {}, { capability: 0, profiles: f, open: f, close: f }, { capability: 1, profiles: f }, { capability: true, profiles: f, open: f, close: f }, { capability: 1, profiles: f, open: f, close: f }].map(profilesReady), [false, false, false, false, false, true]);
  assert.doesNotMatch(bare(read('ui/reception-desk/desk-host.mjs')), /profiles/, 'le raccord ne fournit aucun port');
});
test('aucun stockage, aucune table, aucune commande Restaurant', () => {
  for (const file of FILES.filter(f => f.endsWith('.mjs'))) { const code = bare(read('ui/reception-desk/' + file)); assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|fetch\(|p_tables?\b|table_id|RestoPlacement|RestoQuickRelease|RestoExpress|express_/, file); }
  for (const file of FILES) for (const [, name, v] of read('ui/reception-desk/' + file).matchAll(/(desk-[a-z]+\.mjs|reception-desk\.(?:mjs|css))\?v=([\w.-]+)/g)) assert.equal(v, 'lf391desk3-lfrecmentions1', file + name);
});

// Le contrat privé actuel du rôle Réception ne couvre que les réservations Hôtel.
test('mentions : aucun champ ni RPC pour un client extérieur, création non bloquée', () => {
  const desk = read('ui/reception-desk/reception-desk.mjs');
  assert.match(desk, /if \(!hotel\) \{ paint\(node, prefix === 'rmrd-new' \?/); assert.match(desk, /Les mentions VIP, habitués et occasions des clients extérieurs sont à transmettre au restaurant/); assert.match(desk, /d\.type === 'hotel'\) d\.mentions = m/);
  assert.match(desk, /if \(wanted\.type === 'hotel' && hasMentions\(wanted\.mentions\)/);
  assert.match(desk, /mentions\.load\(hotel\.map\(r => r\.id\)\)/);
  assert.match(desk, /typeOf\(row\.id\) === 'hotel' && mentionsReady\(\)/);
  assert.match(desk, /done = \{ \.\.\.state\.request, id:/, 'création confirmée quelle que soit la mention');
});
