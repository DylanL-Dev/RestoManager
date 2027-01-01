'use strict';
// LF-CDF-01 B3aR1 — cycle de vie de l'ouverture du Coup de feu dans la VRAIE station (époque de périmètre,
// skin V2 / classique). Même bac à sable que cdf-b3a-station-exclusivity. Exécute le code réel
// (ui/employee/rm-employee-station.mjs, fonctions rushRead → openRush) dans un bac à sable, imports différés
// et contrôlés. Dépendances de la station SIMULÉES (MOCK identifié) ; aucun réseau.
// STATION_B=<autre copie> permet de rejouer la preuve sur une version antérieure (RED).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = process.env.STATION_B || path.join(__dirname, '../ui/employee/rm-employee-station.mjs');
const text = fs.readFileSync(file, 'utf8');
const start = text.indexOf('function rushRead()');
const endMark = 'function openRush() {';
const end = text.indexOf('\n}\n', text.indexOf(endMark)) + 3;
assert.ok(start > 0 && end > start, 'fonctions du raccord trouvées');
const source = text.slice(start, end).replace(/\bimport\(/g, '__import(').replace(/import\.meta\.url/g, '__meta');

const skinStub = log => { let open = false; return {rush(v) { open = v; log.skin.push(v); }, get rushOpen() { return open; }}; };
// Transition réelle de périmètre telle que refresh() l'applique : nouvelle clé ⇒ époque +1 (toute transition).
const setScope = (ctx, key) => { if (ctx.employeeWorkScopeKey(ctx.snapshot) !== key) ctx.scopeEpoch++; ctx.snapshot = {...ctx.snapshot, scopeKey: key, rights: {defaultScope: key ? 'mine' : null}}; };
const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return {p, resolve, reject}; };
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };

function sandbox({cdf = true, facade = true, v2 = false} = {}) {
  const log = {mounts: 0, express: 0, imports: [], skin: [], draws: 0};
  const pending = [];
  const ctx = {
    snapshot: {scopeKey: 'A:mine:rang-1', rights: {defaultScope: 'mine'}, at: '2027-01-01T19:00:00Z', service: {from: '', to: ''}},
    sessionSeal: 'seal-A', generation: 1, mode: 'rush', rush: undefined, cdfApplied: null, cdfApplySeq: 1, scopeEpoch: 0, rushGesture: 0,
    root: {hidden: false}, skin: v2 ? skinStub(log) : null, selected: null, release: null, reassignment: null,
    window: {RestoCdfB2: cdf ? 1 : 0}, history: {replaceState() {}}, draw() { log.draws++; },
    __meta: 'http://127.0.0.1/ui/employee/rm-employee-station.mjs', URL,
    document: {querySelector: () => ({content: 'b2'}), createElement: () => ({className: '', hidden: false, remove() {}, addEventListener() {}}), body: {append() {}},
      head: {append(link) { log.imports.push('style:' + link.href); setImmediate(() => link.onload?.()); }}},
    cdfWanted: () => ctx.window.RestoCdfB2 === 1,
    employeeWorkScopeKey: s => s?.scopeKey ?? null,
    readServerRights: r => ({defaultScope: r?.defaultScope ?? null}),
    olderResponse: e => e !== ctx.generation,
    model: () => ({}), escortFresh: () => true, emptyRush: () => ({loaded: false}), escortDecision: () => 'acquire',
    openReservation: () => true, roomProjectionFresh: () => true,
    __import(url) {
      log.imports.push(url);
      const d = deferred();
      pending.push({url, d});
      return d.p;
    }
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(source + '\nglobalThis.openRush = openRush;', ctx);
  const resolveAll = () => {
    while (pending.length) {
      const {url, d} = pending.shift();
      if (url.includes('cdf-station-adapter')) d.resolve({mountStationPosteCommande: () => { if (!facade) return null; log.mounts++; return {update() { log.updates = (log.updates || 0) + 1; }, destroy() { log.destroyed = (log.destroyed || 0) + 1; }}; }});
      else if (url.includes('cdf-view')) d.resolve({mountCommandView() {}});
      else d.resolve({mountExpress: () => { log.express++; return {open() {}, close() {}}; }});
    }
  };
  return {ctx, log, resolveAll, pending};
}


const A = 'A:mine:rang-1', B = 'B:mine:rang-2';
const settle = async (resolveAll) => { for (let i = 0; i < 3; i++) { await flush(); resolveAll(); } await flush(); };

test('B3aR1 probe Victor : A→B→A pendant les imports, même sceau et génération ⇒ 0 montage, 0 repli', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const p = ctx.openRush(); await flush();
  setScope(ctx, B); ctx.cdfApplySeq++; setScope(ctx, A); ctx.cdfApplySeq++;      // cdfApplySeq 1→2→3
  await settle(resolveAll); await p;
  assert.equal(ctx.employeeWorkScopeKey(ctx.snapshot), A, 'retour identique à A');
  assert.equal(log.mounts, 0); assert.equal(log.express, 0);
});
test('B3aR1 A→aucun→A pendant les imports ⇒ 0 montage, 0 repli', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const p = ctx.openRush(); await flush();
  setScope(ctx, null); setScope(ctx, A);
  await settle(resolveAll); await p;
  assert.equal(log.mounts, 0); assert.equal(log.express, 0);
});
test('B3aR1 A→B→A pendant l’import de REPLI (façade indisponible) ⇒ aucun Express', async () => {
  const {ctx, log, resolveAll, pending} = sandbox({facade: false});
  const p = ctx.openRush(); await flush(); resolveAll(); await flush();
  assert.ok(pending.some(x => x.url.includes('service-v3-express')), 'import de repli en cours');
  setScope(ctx, B); setScope(ctx, A);
  await settle(resolveAll); await p;
  assert.equal(log.express, 0);
});
test('B3aR1 deux gestes A, A→B→A entre-temps ⇒ aucune des deux n’ouvre', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const a = ctx.openRush(), b = ctx.openRush(); await flush();
  setScope(ctx, B); setScope(ctx, A);
  await settle(resolveAll); await Promise.all([a, b]);
  assert.equal(log.mounts, 0); assert.equal(log.express, 0);
});
test('B3aR1 nouveau geste APRÈS A→B→A ⇒ ouvre A une fois (le retour n’est pas bloqué pour un vrai geste)', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const a = ctx.openRush(); await flush(); setScope(ctx, B); setScope(ctx, A); await settle(resolveAll); await a;
  assert.equal(log.mounts, 0);
  const n = ctx.openRush(); await settle(resolveAll); await n;
  assert.equal(log.mounts, 1); assert.equal(log.express, 0);
});
test('B3aR1 nouveau geste sous B pendant l’import A ⇒ A rejeté, B monté une fois (le geste B n’est pas annulé)', async () => {
  const {ctx, log, resolveAll} = sandbox({v2: true});
  const a = ctx.openRush(); await flush(); setScope(ctx, B);
  const b = ctx.openRush();
  await settle(resolveAll); await Promise.all([a, b]);
  assert.equal(log.mounts, 1); assert.equal(ctx.mode, 'rush', 'le geste B garde le mode Coup de feu');
  assert.equal(ctx.skin.rushOpen, true);
});
test('B3aR1 V2 : demande périmée abandonnée ⇒ retour au Live Floor (aucun mode Coup de feu orphelin)', async () => {
  const {ctx, log, resolveAll} = sandbox({v2: true});
  const p = ctx.openRush(); await flush(); setScope(ctx, B);
  await settle(resolveAll); await p;
  assert.equal(log.mounts, 0); assert.equal(ctx.mode, 'floor'); assert.equal(ctx.skin.rushOpen, false);
});
test('B3aR1 classique : demande périmée abandonnée ⇒ mode inchangé (bouton « Ouvrir Coup de feu », geste requis)', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const p = ctx.openRush(); await flush(); setScope(ctx, B);
  await settle(resolveAll); await p;
  assert.equal(log.mounts, 0); assert.equal(ctx.mode, 'rush');
});
test('B3aR1 V2 : montage ⇒ skin.rushOpen vrai ; réouverture = open() seul, jamais de remontage ; update sans remontage', async () => {
  const {ctx, log, resolveAll} = sandbox({v2: true});
  const p = ctx.openRush(); await settle(resolveAll); await p;
  assert.equal(log.mounts, 1); assert.deepEqual(log.skin, [true]);
  const q = ctx.openRush(); await settle(resolveAll); await q;
  ctx.rush.update(); ctx.rush.update();
  assert.equal(log.mounts, 1); assert.equal(log.updates, 2);
  assert.equal(log.imports.filter(u => u.includes('cdf-station-adapter')).length, 1);
});
test('B3aR1 V2 : fermeture par l’hôte (rafraîchissement A→B) ⇒ skin.rushOpen faux, Live Floor, une seule destruction', async () => {
  const {ctx, log, resolveAll} = sandbox({v2: true});
  const p = ctx.openRush(); await settle(resolveAll); await p;
  const handle = ctx.rush; setScope(ctx, B); handle.close(); handle.close();
  assert.equal(ctx.rush, null); assert.equal(ctx.skin.rushOpen, false); assert.equal(ctx.mode, 'floor');
  assert.equal(log.destroyed, 1);
});
test('B3aR1 classique : fermeture par l’hôte ⇒ mode conservé (parcours historique), rien remonté', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const p = ctx.openRush(); await settle(resolveAll); await p;
  ctx.rush.close();
  assert.equal(ctx.rush, null); assert.equal(ctx.mode, 'rush'); assert.equal(log.mounts, 1);
});
test('B3aR1 OFF (historique) : A→B→A pendant l’import Express ⇒ refus sûr, aucun montage', async () => {
  const {ctx, log, resolveAll} = sandbox({cdf: false});
  const p = ctx.openRush(); await flush(); setScope(ctx, B); setScope(ctx, A);
  await settle(resolveAll); await p;
  assert.equal(log.express, 0); assert.ok(!log.imports.some(u => u.includes('coupdefeu')));
});
test('B3aR1 OFF (historique) : contexte inchangé ⇒ Express ouvert comme avant', async () => {
  const {ctx, log, resolveAll} = sandbox({cdf: false});
  const p = ctx.openRush(); await settle(resolveAll); await p;
  assert.equal(log.express, 1); assert.equal(log.mounts, 0);
});
const stationText = fs.readFileSync(process.env.STATION_B || path.join(__dirname, '../ui/employee/rm-employee-station.mjs'), 'utf8');
test('B3aR1 source : draw() ne relance Coup de feu QUE sur demande explicite non consommée', () => {
  const draw = stationText.slice(stationText.indexOf('function draw()'), stationText.indexOf('function repaintSnapshot()'));
  assert.doesNotMatch(draw, /!skin\.rushOpen\)\s*startRush\(\)/, 'plus de relance sur simple redessin');
  assert.match(draw, /rushDemand\)\s*\{rushDemand = false;startRush\(\);\}/);
});
test('B3aR1 source : toute transition de périmètre (et la purge) avance l’époque', () => {
  assert.match(stationText, /if \(employeeWorkScopeKey\(value\) !== before\) scopeEpoch\+\+;/);
  const clear = stationText.slice(stationText.indexOf('function clearSnapshot()'), stationText.indexOf('function clearSession()'));
  assert.match(clear, /scopeEpoch\+\+/);
});
