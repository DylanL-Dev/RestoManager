'use strict';
/* LF-ONBOARDING-01 — contenu, droits simulés et isolation du didacticiel. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const dir = path.join(__dirname, '..', 'ui', 'learning'), load = f => import('file://' + path.join(dir, f));
const rm016 = require('../service-v3-tutorial-model.js');

/** Joue une leçon comme un utilisateur : chaque étape doit être atteignable avec ces gestes. */
const PLAY = {
  pin: {profile: [['profile', 'lea']], 'pin-ok': [['key', '2'], ['key', '5'], ['key', '8'], ['key', '0']]},
  escort: {accompany: [['accompany', 'r1']], choose: [['choose', '2']], install: [['install']]},
  release: {table: [['table', '1']], release: [['release']], 'release-yes': [['release-yes']]},
  change: {change: [['change', 'r1']], 'change-yes': [['change-yes', '2']]},
  offline: {'offline-on': [['offline']], 'offline-off': [['offline']]}, lock: {lock: [['lock']]}, ranks: {'ranks-off': [['ranks']]}, 'ranks-manager': {'ranks-off': [['ranks']]},
  book: {'pax-4': [['pax', '+'], ['pax', '+']], slot: [['slot', '19:30']], book: [['room-number', '204'], ['book']]},
  alternatives: {'refused:slot': [['slot', '19:15']], slot: [['slot', '19:00']]}, follow: {'ask-cancel': [['ask-cancel', 'r2']], 'cancel-booking': [['cancel-booking']]},
  team: {open: [['open', 'newemployee']], 'team-save': [['draft-name', 'Sacha'], ['draft-pin', '1111'], ['team-save']]}, device: {pair: [['pair']], 'pair-done': [['pair-done']]},
  rooms: {room: [['room', 'veranda']], 'room-reserve': [['room-apply', 'reserve']]}, closeout: {'refused:close-day': [['close-day']], forgot: [['forgot', 'f1']], 'forgot-yes': [['forgot-yes']], 'close-day': [['close-day']]}
};

test('chaque leçon de chaque métier se termine avec les gestes décrits', async () => {
  const {LESSONS, ROLES, lessonsFor} = await load('lf-learning-content.mjs'), {createSim, act} = await load('lf-learning-sim.mjs');
  assert.equal(new Set(LESSONS.map(l => l.id)).size, LESSONS.length);
  for (const r of ROLES) { assert.ok(lessonsFor(r.id, 'quick').length >= 2, r.id); assert.ok(lessonsFor(r.id).length > lessonsFor(r.id, 'quick').length, r.id); }
  for (const l of LESSONS) {
    let s = createSim(l.start); const moves = PLAY[l.id.startsWith('escort') ? 'escort' : l.id] || {};
    for (const st of l.steps) {
      assert.ok(st.say.length > 15 && st.say.length < 170, l.id + ' : ' + st.say); if (!st.on) continue;
      assert.ok(st.hint, l.id); let event = null;
      for (const [a, v] of moves[st.on] || []) { const r = act(s, a, v); s = r.state; event = r.event ?? 'refused:' + a; }
      assert.equal(event, st.on, l.id);
    }
  }
});
test('les droits simulés suivent les règles livrées', async () => {
  const {createSim, act, visibleArrivals, visibleTables, proposals, PIN_DEMO} = await load('lf-learning-sim.mjs');
  let s = createSim({actor: 'lea'}); assert.deepEqual(visibleArrivals(s).map(a => a.id), ['r1']); assert.ok(visibleTables(s).every(t => t.rank === 'A'));
  assert.equal(act(s, 'accompany', 'r2').event, null, 'hors rang');
  assert.equal(visibleArrivals(act(s, 'ranks').state).length, 2);
  const taken = act(s, 'accompany', 'r1').state; assert.equal(act({...taken, actor: 'ines'}, 'accompany', 'r1').event, null, 'prise exclusive');
  assert.ok(proposals(taken, taken.arrivals[0]).length <= 2);
  assert.equal(act(createSim({actor: 'ines'}), 'change', 'r1').event, null, 'Accueil sans réaffectation');
  const seated = act(taken, 'install').state; assert.equal(act(seated, 'change', 'r1').event, null, 'pas de changement après installation');
  assert.equal(act(act(seated, 'table', '1').state, 'release-yes').event, null, 'libération sans confirmation refusée');
  assert.equal(act({...s, offline: true}, 'accompany', 'r1').event, null, 'hors ligne');
  let p = createSim({screen: 'pin', actor: 'lea'}); for (const k of '1234') p = act(p, 'key', k).state; assert.equal(p.screen, 'pin'); assert.ok(p.note.includes(PIN_DEMO));
  assert.equal(act({...createSim(), room: 'main'}, 'room-apply', 'closed').event, null, 'salle avec engagements protégée');
  const before = JSON.stringify(s); act(s, 'accompany', 'r1'); assert.equal(JSON.stringify(s), before, 'état d’entrée non modifié');
});
test('RM-016 est réutilisé : visites existantes et ouvertes au bon rôle', async () => {
  const {LESSONS, ROLES} = await load('lf-learning-content.mjs');
  for (const l of LESSONS.filter(x => x.guide)) for (const role of l.roles) assert.ok(rm016.available(ROLES.find(r => r.id === role).rm016, {closeout: true}).some(g => g.id === l.guide), l.id + ' → ' + l.guide);
});
test('progression, astuces et célébrations restent discrètes et sans donnée personnelle', async () => {
  const {createProgress, pickTip, milestone} = await load('lf-learning-state.mjs'), {LESSONS, lessonsFor} = await load('lf-learning-content.mjs');
  const mem = {v: {}, getItem(k) { return this.v[k] ?? null; }, setItem(k, x) { this.v[k] = x; }};
  const p = createProgress({scope: 'a/b', storage: mem}), [first] = lessonsFor('server', 'quick'); p.complete(first);
  assert.equal(milestone({role: 'server', lesson: first, progress: p}).id, 'first'); p.party('first'); assert.equal(milestone({role: 'server', lesson: first, progress: p}), null);
  assert.ok(createProgress({scope: 'a/b', storage: mem}).done(first)); assert.ok(!createProgress({scope: 'autre', storage: mem}).done(first));
  assert.doesNotMatch(JSON.stringify(mem.v), /Martin|Durand|204|2580|Léa/);
  for (const l of LESSONS.filter(x => ['release', 'closeout', 'follow'].includes(x.id))) { const q = createProgress(); q.complete(l); assert.equal(milestone({role: l.roles[0], lesson: l, progress: q}), null, l.id + ' : jamais fêté'); }
  const args = {role: 'server', when: 'accompany', progress: p, now: 1e9};
  const tip = pickTip(args); assert.ok(tip); assert.equal(pickTip({...args, busy: true}), null); assert.equal(pickTip({...args, last: 1e9 - 1000}), null); p.seen(tip); assert.equal(pickTip(args), null);
  p.set('partyOff', true); for (const l of lessonsFor('server')) p.complete(l); assert.equal(milestone({role: 'server', lesson: lessonsFor('server')[0], progress: p}), null);
  const broken = createProgress({scope: 'x', storage: {getItem() { throw Error('bloqué'); }, setItem() { throw Error('bloqué'); }}}); broken.complete(first); assert.equal(broken.kept, false);
});
test('aucun réseau, aucun accès au service, fonctions non livrées non actionnables', () => {
  const files = fs.readdirSync(dir), source = files.filter(f => /\.m?js$/.test(f)).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|supabase\.|createClient|\.rpc\(|https?:\/\/(?!www\.w3)/i);
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /connect-src 'none'; form-action 'none'/);
  const up = source.slice(source.indexOf('class="lfl-up"'), source.indexOf('Une question')); assert.doesNotMatch(up, /data-go|data-sim|<button/);
  assert.match(fs.readFileSync(path.join(dir, 'lf-learning.css'), 'utf8'), /prefers-reduced-motion/);
});
