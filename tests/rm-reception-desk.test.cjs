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
  assert.match(html, /name="restomanager-reception-desk" content="on"/); assert.match(host, /space \?\?= mountReceptionSpace\(root, options\)/); assert.ok(worker.includes('|(?:^|-)lf391desk2|') && worker.includes('|(?:^|-)lfrecdoc1|(?:^|-)lfrecmentions1|(?:^|-)lf366resp1)$'));
  for (const file of FILES) assert.ok(worker.includes(`"ui/reception-desk/${file}?v=lf391desk2-lfrecmentions1"`), file);
});
test('demandes : chambre pour l’hôtel, nom pour un extérieur, jamais les deux', async () => {
  const { deskRequest, missingForSlots } = await load('ui/reception-desk/desk-booking.mjs');
  assert.equal(deskRequest(draft()).request.room, '12'); assert.ok(deskRequest(draft({ room: ' ' })).errors.room);
  const outside = deskRequest(draft({ type: 'exterieur', name: 'Ina', room: '12' })); assert.equal('room' in outside.request, false); assert.equal(outside.request.name, 'Ina');
  for (const name of ['', '  ', 'Anonyme', 'client extérieur']) assert.ok(deskRequest(draft({ type: 'exterieur', name })).errors.name, name);
  assert.ok(deskRequest(draft({ guests: 51 })).errors.guests); assert.ok(deskRequest(draft({ type: 'exterieur', name: 'Ina', time: '' })).errors.time);
  assert.deepEqual([missingForSlots(draft()), missingForSlots(draft({ room: '' })), missingForSlots(draft({ type: 'exterieur', room: '' })), missingForSlots(draft({ guests: 0 }))], [null, 'room', null, 'guests']);
});
test('contrat Extérieur : rien sans preuve du serveur, même clé après une coupure', async () => {
  const { createTypedGateway } = await load('ui/reception-desk/desk-booking.mjs'), calls = []; let answer = { error: { code: 'PGRST202' } }, n = 0;
  const g = createTypedGateway({ rpc: async (name, args) => { calls.push([name, args]); return answer; }, parisInstant: () => 0, key: () => 'k' + ++n });
  await assert.rejects(g.confirm({ name: 'Ina' }), { code: 'TYPED_CONTRACT_MISSING' }); await assert.rejects(g.evaluateSlots({ guests: 2 }, []), { code: 'TYPED_CONTRACT_MISSING' }); assert.equal(calls.length, 0);
  assert.equal(await g.reservations(), null); assert.equal(g.active, false); await g.reservations(); assert.equal(calls.length, 1, 'absent : plus jamais redemandé');
  const h = createTypedGateway({ rpc: async (name, args) => { calls.push([name, args]); return answer; }, parisInstant: () => 0, key: () => 'k' + ++n }); answer = { error: { code: '08006' } }; await assert.rejects(h.reservations()); assert.equal(h.active, null, 'une panne ne prouve rien'); answer = { data: [] }; await h.reservations(); assert.equal(h.active, true);
  const request = { name: 'Ina', guests: 2, date: 'd', time: 't', notes: '' }; answer = { error: { code: '08006' } }; await assert.rejects(h.confirm(request)); answer = { data: { ok: true, reservation: { id: 'r' } } }; await h.confirm(request); await h.confirm(request);
  const sent = calls.filter(([name]) => name === 'reception_confirm_booking_v2').map(([, a]) => a); assert.equal(sent[0].p_key, sent[1].p_key); assert.notEqual(sent[1].p_key, sent[2].p_key); assert.equal(sent[0].p_room, null); assert.equal(sent[0].p_type, 'exterieur');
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
  for (const file of FILES) for (const [, name, v] of read('ui/reception-desk/' + file).matchAll(/(desk-[a-z]+\.mjs|reception-desk\.(?:mjs|css))\?v=([\w.-]+)/g)) assert.equal(v, 'lf391desk2-lfrecmentions1', file + name);
});
