'use strict';
// LF-CDF-01 B3a — exclusivité de l'ouverture du Coup de feu dans la VRAIE station. Exécute le code réel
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

const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return {p, resolve, reject}; };
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };

function sandbox({cdf = true, facade = true} = {}) {
  const log = {mounts: 0, express: 0, imports: []};
  const pending = [];
  const ctx = {
    snapshot: {scopeKey: 'A:mine:rang-1', rights: {defaultScope: 'mine'}, at: '2027-01-01T19:00:00Z', service: {from: '', to: ''}},
    sessionSeal: 'seal-A', generation: 1, mode: 'rush', rush: undefined, cdfApplied: null, cdfApplySeq: 1, scopeEpoch: 0, rushGesture: 0,
    root: {hidden: false}, skin: null, selected: null, release: null, reassignment: null,
    window: {RestoCdfB2: cdf ? 1 : 0}, history: {replaceState() {}}, draw() {},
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
      if (url.includes('cdf-station-adapter')) d.resolve({mountStationPosteCommande: () => { if (!facade) return null; log.mounts++; return {update() {}, destroy() {}}; }});
      else if (url.includes('cdf-view')) d.resolve({mountCommandView() {}});
      else d.resolve({mountExpress: () => { log.express++; return {open() {}, close() {}}; }});
    }
  };
  return {ctx, log, resolveAll, pending};
}

test('B3a deux openRush de la même génération, imports en cours ⇒ UN seul montage', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const a = ctx.openRush(), b = ctx.openRush();
  await flush(); resolveAll(); await flush(); resolveAll(); await Promise.all([a, b]);
  assert.equal(log.mounts, 1); assert.equal(log.express, 0);
  assert.equal(log.imports.filter(u => u.includes('cdf-station-adapter')).length, 1, 'second appel sérialisé : réutilise le montage');
});
for (const [label, change] of [
  ['A→B (nouveau sceau)', ctx => { ctx.sessionSeal = 'seal-B'; }],
  ['déconnexion (sceau nul)', ctx => { ctx.sessionSeal = null; }],
  ['périmètre perdu (aucun rang)', ctx => { ctx.snapshot = {...ctx.snapshot, scopeKey: null, rights: {defaultScope: null}}; }],
  ['rafraîchissement : clé de périmètre changée SANS génération', ctx => { ctx.snapshot = {...ctx.snapshot, scopeKey: 'A:mine:rang-2'}; }],
  ['génération plus récente', ctx => { ctx.generation++; }],
  ['mode quitté', ctx => { ctx.mode = 'floor'; }],
  ['drapeau retiré', ctx => { ctx.window.RestoCdfB2 = 0; }]
]) test(`B3a ${label} pendant l’import ⇒ abandon : aucun montage, AUCUN repli Express`, async () => {
  const {ctx, log, resolveAll} = sandbox();
  const p = ctx.openRush();
  await flush(); change(ctx); resolveAll(); await flush(); resolveAll(); await p;
  assert.equal(log.mounts, 0); assert.equal(log.express, 0);
  assert.equal(log.imports.some(u => u.includes('service-v3-express')), false);
  assert.ok(!ctx.rush);
});
test('B3a façade indisponible ⇒ repli Express seulement si le contexte exact est inchangé après CHAQUE attente', async () => {
  let s = sandbox({facade: false});
  let p = s.ctx.openRush(); await flush(); s.resolveAll(); await flush(); s.resolveAll(); await flush(); await p;
  assert.equal(s.log.express, 1, 'contexte identique : repli');
  s = sandbox({facade: false});
  p = s.ctx.openRush(); await flush(); s.resolveAll(); await flush();
  s.ctx.snapshot = {...s.ctx.snapshot, scopeKey: 'B:all:null'};          // pendant l'import Express
  s.resolveAll(); await flush(); await p;
  assert.equal(s.log.express, 0, 'clé changée pendant le 2e import : rien');
});
test('B3a ouverture A abandonnée puis ouverture B sérialisée ⇒ B monté une seule fois', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const a = ctx.openRush();
  await flush();
  ctx.sessionSeal = 'seal-B'; ctx.snapshot = {...ctx.snapshot, scopeKey: 'B:mine:rang-3'};
  const b = ctx.openRush();
  resolveAll(); await flush(); resolveAll(); await flush(); resolveAll(); await Promise.all([a, b]);
  assert.equal(log.mounts, 1); assert.equal(log.express, 0);
});
test('B3a sans drapeau : chemin historique Express, même vérification exacte', async () => {
  const {ctx, log, resolveAll} = sandbox({cdf: false});
  const p = ctx.openRush(); await flush(); resolveAll(); await p;
  assert.equal(log.express, 1); assert.equal(log.mounts, 0);
});

test('B3a probe Oscar : deux demandes sous A, contexte → B pendant le 1er import ⇒ la 2e (intention A) n’ouvre PAS B sans geste', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const first = ctx.openRush(), second = ctx.openRush();      // deux gestes sous A
  await flush();
  ctx.sessionSeal = 'seal-B'; ctx.snapshot = {...ctx.snapshot, scopeKey: 'B:mine:rang-3'};
  for (let i = 0; i < 4; i++) { resolveAll(); await flush(); }
  await Promise.all([first, second]);
  assert.equal(log.mounts, 0, 'aucune ouverture de B sans nouveau geste'); assert.equal(log.express, 0);
  assert.ok(!ctx.rush);
});
test('B3a nouvelle demande EXPLICITE sous B (après le changement) ⇒ reste valide, B monté une fois', async () => {
  const {ctx, log, resolveAll} = sandbox();
  const stale = ctx.openRush();
  await flush();
  ctx.sessionSeal = 'seal-B'; ctx.snapshot = {...ctx.snapshot, scopeKey: 'B:mine:rang-3'};
  const fresh = ctx.openRush();                                // geste fait sous B
  for (let i = 0; i < 4; i++) { resolveAll(); await flush(); }
  await Promise.all([stale, fresh]);
  assert.equal(log.mounts, 1); assert.equal(log.express, 0);
});
test('B3a intention A devenue B avant le repli Express (façade indisponible) ⇒ aucun import Express', async () => {
  const {ctx, log, resolveAll, pending} = sandbox({facade: false});
  const p = ctx.openRush();
  await flush(); resolveAll();                                  // imports CDF résolus → façade indisponible
  ctx.snapshot = {...ctx.snapshot, scopeKey: 'A:mine:rang-9'};  // rafraîchissement réel, même génération
  for (let i = 0; i < 3; i++) { await flush(); resolveAll(); }
  await p;
  assert.equal(log.imports.some(u => u.includes('service-v3-express')), false); assert.equal(log.express, 0);
  assert.equal(pending.length, 0);
});
test('B3a OFF (drapeau absent) : aucun import de module Coup de feu, aucune écriture de preuve', async () => {
  const {ctx, log, resolveAll} = sandbox({cdf: false});
  const p = ctx.openRush(); await flush(); resolveAll(); await p;
  assert.equal(log.imports.some(u => u.includes('coupdefeu')), false);
  assert.equal(ctx.cdfApplied, null); assert.equal(ctx.cdfApplySeq, 1);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /if \(cdfWanted\(\)\) cdfApplied = sessionSeal \?/, 'estampillage conditionné au drapeau');
});
test('B3a une seule URL par module Coup de feu (station + ui/coupdefeu) : aucune double instance', () => {
  const dir = path.join(__dirname, '../ui/coupdefeu');
  const sources = [...fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).map(f => ['ui/coupdefeu/' + f, fs.readFileSync(path.join(dir, f), 'utf8')]),
    ['ui/employee/rm-employee-station.mjs', fs.readFileSync(path.join(__dirname, '../ui/employee/rm-employee-station.mjs'), 'utf8')]];
  const urls = new Map();
  for (const [file, text] of sources) for (const [, ref] of text.matchAll(/(?:from\s+|import\(|new URL\()'([^']*cdf[\w-]*\.(?:mjs|css)[^']*)'/g)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), ref.split('?')[0]));
    if (!urls.has(target)) urls.set(target, new Set());
    urls.get(target).add(ref.split('?')[1] ?? '');
  }
  assert.ok(urls.size >= 5);
  for (const [target, queries] of urls) assert.equal(queries.size, 1, `${target} : ${[...queries].join(' / ')}`);
});
