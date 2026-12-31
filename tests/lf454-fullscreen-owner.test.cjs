'use strict';
// LF454 — propriétaire du plein écran : courses entre la demande native, sa réponse et le contexte. DOM simulé,
// aucune horloge : chaque réponse du navigateur est déclenchée à la main, l'ordre est donc toujours le même.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.resolve(__dirname, '../ui/fullscreen/native-fullscreen.mjs')).href);
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const A = 'A', B = 'B';

async function setup({ enabled = true, gesture = true } = {}) {
  const { createFullscreenOwner } = await load(), log = { request: 0, exit: 0, events: [] }, requests = [], exits = [];
  const stack = [], state = { scope: A, gesture, autoExit: true };
  const root = { matches: () => stack.includes(root) }, third = { name: 'tiers' };
  if (enabled) root.requestFullscreen = () => { log.request++; return new Promise((resolve, reject) => requests.push({ resolve, reject })); };
  const doc = { fullscreenEnabled: enabled, get fullscreenElement() { return stack.at(-1) ?? null; },
    exitFullscreen() { log.exit++; if (!state.autoExit) return new Promise((resolve, reject) => exits.push({ resolve, reject })); stack.pop(); owner.changed(); return Promise.resolve(); } };
  const owner = createFullscreenOwner({ doc, root, scope: () => state.scope, gesture: () => state.gesture, notify: e => log.events.push(e.closed ? 'closed' : e.retained ? 'retained' : 'update') });
  const put = node => { stack.push(node); owner.changed(); }, drop = () => { stack.pop(); owner.changed(); };
  const grant = async (i = 0) => { put(root); requests[i].resolve(); await flush(); };
  return { owner, log, requests, exits, stack, state, root, third, doc, put, drop, grant, shape: () => [owner.active, owner.shown, stack.length, log.request, log.exit] };
}

test('entrée, conservation puis sortie : une demande, une sortie', async () => {
  const t = await setup(); assert.equal(t.owner.enter(), true); assert.equal(t.owner.shown, false, 'rien d’annoncé avant la réponse');
  await t.grant(); assert.deepEqual(t.shape(), [true, true, 1, 1, 0]);
  for (let i = 0; i < 5; i++) assert.equal(t.owner.enter(), true); assert.equal(t.log.request, 1, 'adopter n’appelle pas l’API');
  t.owner.exit(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 1]); assert.deepEqual(t.log.events, ['update', 'closed']);
  assert.equal(t.owner.enter(), true); assert.equal(t.log.request, 2, 'une nouvelle entrée reste possible');
});
test('course 1 : obtenu puis perdu avant la réponse, aucun plein écran fantôme', async () => {
  const t = await setup(); t.owner.enter(); t.put(t.root); t.drop();
  assert.deepEqual([t.owner.active, t.owner.enter(), t.log.request], [false, false, 1], 'ticket conservé, nouvelle demande bloquée');
  t.requests[0].resolve(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 0]); assert.deepEqual(t.log.events, ['closed']);
  assert.equal(t.owner.enter(), true, 'libre après la réponse');
});
test('course 1 bis : réponse positive sans racine affichée, jamais confirmée', async () => {
  const t = await setup(); t.owner.enter(); t.requests[0].resolve(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 0]);
});
test('course 1 ter : racine reprise par un tiers après la perte, jamais refermée', async () => {
  const t = await setup(); t.owner.enter(); t.put(t.root); t.drop(); t.put(t.root); t.requests[0].resolve(); await flush();
  assert.deepEqual(t.shape(), [false, false, 1, 1, 0]);
});
test('course 2 : A en attente, contexte B, B demande, puis A répond : aucune racine orpheline', async () => {
  const t = await setup(); t.owner.enter(); t.state.scope = B; t.owner.check();
  assert.equal(t.owner.enter(), false); assert.equal(t.log.request, 1, 'B n’envoie rien tant que A n’a pas répondu');
  await t.grant(); assert.deepEqual(t.shape(), [false, false, 0, 1, 1], 'la racine de A est refermée');
  assert.equal(t.owner.enter(), true); assert.equal(t.log.request, 2); await t.grant(1); assert.deepEqual(t.shape(), [true, true, 1, 2, 1], 'B obtient le sien');
});
test('course 2 bis : retour au contexte A avant la réponse, le ticket annulé le reste', async () => {
  const t = await setup(); t.owner.enter(); t.state.scope = B; t.owner.check(); t.state.scope = A; assert.equal(t.owner.enter(), false);
  await t.grant(); assert.deepEqual(t.shape(), [false, false, 0, 1, 1]);
});
test('contexte changé sans événement : la réponse est quand même refusée', async () => {
  const t = await setup(); t.owner.enter(); t.state.scope = B; await t.grant(); assert.deepEqual(t.log.events, ['closed'], 'jamais annoncé actif, même un instant'); assert.deepEqual(t.shape(), [false, false, 0, 1, 1]);
});
for (const next of [null, B]) test('réponse native avec changement silencieux vers ' + (next ?? 'fermé') + ' et sortie refusée : retour A ne réadopte pas', async () => {
  const t = await setup(); t.owner.enter(); t.state.autoExit = false; t.state.scope = next;
  await t.grant(); assert.equal(t.log.exit, 1); t.exits[0].reject(new TypeError('refus')); await flush();
  // Revenir sans lecture de active() ni notification pendant le contexte différent.
  t.state.scope = A; const events = [...t.log.events];
  for (let i = 0; i < 3; i++) {
    assert.deepEqual([t.owner.active, t.owner.enter(), t.owner.retained, t.owner.shown], [false, false, true, true]);
    t.owner.check(); await flush();
  }
  assert.deepEqual([t.log.request, t.log.exit], [1, 1]); assert.deepEqual(t.log.events, events);
  t.state.autoExit = true; t.owner.exit(); await flush(); assert.deepEqual([t.owner.retained, ...t.shape()], [false, false, false, 0, 1, 2]);
});
test('Quitter pendant l’attente : sortie à la réponse, une seule fois', async () => {
  const t = await setup(); t.owner.enter(); t.owner.exit(); t.owner.exit(); await t.grant(); assert.deepEqual(t.shape(), [false, false, 0, 1, 1]); assert.deepEqual(t.log.events, ['closed']);
});
for (const next of [null, B]) test('contexte ' + (next ?? 'fermé') + ' pendant le plein écran : sortie', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.scope = next; t.owner.check(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 1]);
});
test('entrée bloquée pendant la sortie', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.autoExit = false; t.owner.exit(); t.owner.exit();
  assert.deepEqual([t.owner.enter(), t.log.request, t.log.exit], [false, 1, 1]); t.drop(); t.exits[0].resolve(); await flush(); assert.equal(t.owner.enter(), true);
});
test('exitFullscreen rejeté : la commande reste affichée et réessaie', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.autoExit = false; t.owner.exit(); t.exits[0].reject(new TypeError('refus')); await flush();
  assert.deepEqual(t.shape(), [true, true, 1, 1, 1]); assert.deepEqual(t.log.events, ['update', 'closed', 'retained']);
  t.state.autoExit = true; t.owner.exit(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 2]); assert.equal(t.log.events.at(-1), 'closed');
});
test('exitFullscreen rejeté alors que la page est déjà sortie : terminé', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.autoExit = false; t.owner.exit(); t.stack.pop(); t.exits[0].reject(new TypeError('déjà sorti')); await flush();
  assert.deepEqual(t.shape(), [false, false, 0, 1, 1]);
});
/** Sortie refusée après un changement de contexte : lectures, entrées et contrôles répétés ne doivent plus rien déclencher. */
async function refusedAfter(next) {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.autoExit = false; t.state.scope = next; t.owner.check();
  t.exits[0].reject(new TypeError('refus')); await flush(); return t;
}
for (const next of [null, B]) test('sortie refusée après passage au contexte ' + (next ?? 'fermé') + ' : retenue, jamais adoptée ni relancée', async () => {
  const t = await refusedAfter(next), events = [...t.log.events]; assert.deepEqual(events, ['update', 'closed', 'retained']);
  for (let i = 0; i < 5; i++) { assert.deepEqual([t.owner.active, t.owner.enter(), t.owner.retained, t.owner.shown, t.owner.managed], [false, false, true, true, next !== null]); t.owner.check(); t.owner.changed(); await flush(); }
  assert.deepEqual([t.log.request, t.log.exit], [1, 1], 'une seule sortie, aucune demande'); assert.deepEqual(t.log.events, events, 'aucune annonce répétée');
  t.owner.exit(); t.exits[1].reject(new TypeError('refus')); await flush(); assert.deepEqual([t.log.exit, t.owner.retained, t.owner.active], [2, true, false], 'essai voulu, refusé à nouveau');
  t.state.autoExit = true; t.owner.exit(); await flush(); assert.deepEqual([t.owner.retained, ...t.shape()], [false, false, false, 0, 1, 3]);
  t.state.scope = B; assert.equal(t.owner.enter(), true, 'le nouveau compte entre ensuite pour lui-même');
});
test('retour à l’ancien compte : la racine retenue n’est pas reprise', async () => {
  const t = await refusedAfter(B); t.state.scope = A; assert.deepEqual([t.owner.active, t.owner.enter(), t.owner.retained, t.log.exit], [false, false, true, 1]);
});
test('sortie voulue déjà refusée, puis changement de compte : un seul essai automatique', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.autoExit = false; t.owner.exit(); t.exits[0].reject(new TypeError('refus')); await flush(); assert.equal(t.owner.active, true);
  t.state.scope = B; t.owner.check(); assert.equal(t.log.exit, 2); t.exits[1].reject(new TypeError('refus')); await flush();
  for (let i = 0; i < 4; i++) { t.owner.active; t.owner.enter(); t.owner.check(); await flush(); } assert.equal(t.log.exit, 2);
});
test('racine retenue sous un plein écran tiers : le tiers n’est pas fermé, et sa fin ne relance rien', async () => {
  const t = await refusedAfter(B); t.put(t.third); await flush(); assert.deepEqual([t.log.exit, t.doc.fullscreenElement === t.third], [1, true]);
  t.drop(); await flush(); assert.equal(t.log.exit, 1, 'rien sans geste');
  t.put(t.third); t.owner.exit(); await flush(); assert.equal(t.log.exit, 1, 'essai voulu : attend la fin du tiers'); t.state.autoExit = true; t.drop(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 2]);
});
test('tiers arrivé pendant la sortie refusée : aucune relance à son départ', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.state.autoExit = false; t.state.scope = B; t.owner.check(); t.put(t.third); t.exits[0].reject(new TypeError('refus')); await flush();
  t.drop(); await flush(); assert.deepEqual([t.log.exit, t.owner.retained], [1, true]);
});
test('racine retenue fermée par Échap : tout est libéré', async () => { const t = await refusedAfter(B); t.stack.pop(); assert.equal(t.owner.retained, false, 'écran perdu, événement pas encore reçu'); t.drop(); assert.deepEqual([t.owner.retained, t.owner.shown, t.owner.enter()], [false, false, true]); });
test('tiers seul : ni demande, ni sortie', async () => {
  const t = await setup(); t.put(t.third); assert.equal(t.owner.enter(), false); t.owner.exit(); t.state.scope = B; t.owner.check(); await flush(); assert.deepEqual(t.shape(), [false, false, 1, 0, 0]);
});
test('tiers sur la racine sans ticket : jamais refermé', async () => {
  const t = await setup(); t.put(t.root); assert.equal(t.owner.enter(), false); t.owner.exit(); await flush(); assert.deepEqual(t.shape(), [false, false, 1, 0, 0]);
});
test('tiers par-dessus le nôtre : le nôtre est gardé, et sa sortie attend la fin du tiers', async () => {
  const t = await setup(); t.owner.enter(); await t.grant(); t.put(t.third); assert.equal(t.owner.active, true); t.drop(); assert.equal(t.owner.active, true);
  t.put(t.third); t.owner.exit(); await flush(); assert.equal(t.log.exit, 0); assert.equal(t.doc.fullscreenElement, t.third); assert.equal(t.owner.enter(), false);
  t.drop(); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 1]);
});
test('demande refusée : la vue garde son agrandissement', async () => {
  const t = await setup(); t.owner.enter(); t.requests[0].reject(new TypeError('refus')); await flush(); assert.deepEqual(t.shape(), [false, false, 0, 1, 0]); assert.deepEqual(t.log.events, ['update']);
});
test('sans geste, sans compte autorisé ou sans API : aucun appel natif', async () => {
  let t = await setup({ gesture: false }); assert.equal(t.owner.enter(), false); assert.equal(t.log.request, 0);
  t = await setup(); t.state.scope = null; assert.deepEqual([t.owner.managed, t.owner.enter(), t.log.request], [false, false, 0]);
  t = await setup({ enabled: false }); assert.equal(t.owner.enter(), false); assert.equal(t.log.request, 0);
});
test('focus : visible, activé, hors zone inerte ou désactivée', async () => {
  const { mayFocus } = await load();
  const node = ({ rects = 1, visible = true, disabled = false, inside = null, connected = true } = {}) => ({ isConnected: connected, getClientRects: () => ({ length: rects }), checkVisibility: () => visible, matches: () => disabled, closest: q => (inside && q.includes(inside) ? {} : null) });
  assert.equal(mayFocus(node()), true);
  for (const bad of [{ rects: 0 }, { visible: false }, { disabled: true }, { inside: '[inert]' }, { inside: '[aria-disabled="true"]' }, { inside: '[aria-hidden="true"]' }, { connected: false }]) assert.equal(mayFocus(node(bad)), false, JSON.stringify(bad));
  assert.equal(mayFocus(null), false);
  // Sans checkVisibility (anciens navigateurs) : la visibilité CSS décide.
  const old = visibility => ({ ...node(), checkVisibility: undefined, ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility }) } } });
  assert.deepEqual(['visible', 'hidden', 'collapse'].map(v => mayFocus(old(v))), [true, false, false]);
});
test('raccord : natif sur clic seulement, propriétaire réservé au compte Restaurant, poste salarié inchangé', () => {
  const read = file => require('node:fs').readFileSync(path.resolve(__dirname, '..', file), 'utf8'), floor = read('rm-livefloor.js');
  assert.deepEqual(floor.match(/setFull\([^(),]*,[^()]*\)/g).sort(), ['setFull(!planFull, true)', 'setFull(on, requestNative = false)', 'setFull(true, !screenOwner)'], 'seul le bouton demande le natif');
  assert.match(floor, /setFull\(true, !screenOwner\); \/\/ natif/); assert.match(floor, /if \(on && requestNative && managedScreen\(\)\) screenOwner\.enter\(\);/);
  assert.equal(floor.split('screenOwner.enter()').length, 2);
  assert.match(floor, /if \(!nativeFull && \(managedScreen\(\) \|\| screenOwner\?\.retained\)\) return screenOwner\.exit\(\);/); assert.equal(floor.split('screenOwner.exit()').length, 2);
  // LF440 (#463) : la fermeture du panneau vit dans startPlace ; l'ancien écouteur de clic ne revient pas.
  assert.doesNotMatch(floor + read('scripts/live-floor/module/tablet.js'), /drawerOpen && place && overlayDrawer\(\) && e\.target\.closest/); assert.equal(read('ui/tables-v2/desk-view.mjs').split('fullscreen?.enter()').length, 2);
  assert.doesNotMatch(read('ui/employee/rm-employee-floor.mjs'), /fullscreen/); assert.match(read('ui/fullscreen/native-fullscreen.mjs'), /c\?\.role === 'fb_admin' && !source\.RestoReception/);
  assert.ok(!require('../scripts/build-rm366-station.cjs').ASSETS.some(name => name.includes('native-fullscreen')), 'le paquet du poste n’embarque pas ce module');
});
