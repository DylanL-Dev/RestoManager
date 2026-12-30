'use strict';
// LF-ONBOARDING-01 (#411) : identité, métiers, rangs facultatifs, isolement, progression, rythme des célébrations.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..'), dir = path.join(root, 'ui/learning');
const integratedModules = ['learning-content.mjs','learning-hub.mjs','practice-engine.mjs','tips.mjs','milestones.mjs'];
const load = name => import(path.join(dir, name)), read = file => fs.readFileSync(path.join(root, file), 'utf8');
const model = require('../service-v3-tutorial-model.js');
const drive = (p, ids) => ids.forEach(id => assert.equal(p.act(id), true, id));

test('#411 modules d’aide : ni réseau, ni service, ni stockage direct, ni contenu HTML injecté', () => {
  for (const file of integratedModules) {
    const source = read('ui/learning/' + file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|supabase|\.rpc\(|\.from\(['"]|localStorage|sessionStorage|indexedDB|document\.cookie|innerHTML|insertAdjacentHTML|eval\(|new Function|new Audio/i, file);
  }
  const engine = read('ui/learning/practice-engine.mjs').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(engine, /\b(document|window|globalThis|navigator)\b|^import /m, 'Le moteur ne connaît pas la page');
  assert.doesNotMatch(read('ui/learning/learning.css'), /url\(|@import/);
});

test('#411 chaque exercice et chaque chapitre de la démonstration vont au bout, dans les deux sens', async () => {
  const { SCENARIOS, DEMO, createPractice, demoFrame } = await load('practice-engine.mjs');
  for (const [id, scenario] of Object.entries(SCENARIOS)) {
    const p = createPractice(id); drive(p, scenario.script.map(s => s.act)); assert.equal(p.done, true, id);
    p.restart(); assert.equal(p.done, false);
    assert.equal(p.act('geste-inconnu'), false);
  }
  for (const c of DEMO) {
    const n = SCENARIOS[c.id].script.length;
    for (let i = 0; i <= n; i++) { const f = demoFrame(c.id, i); assert.equal(f.index, i); if (f.next) assert.ok(f.view.actions.some(a => a.id === f.next && !a.disabled), `${c.id} ${i}: le geste annoncé est visible`); }
    assert.deepEqual(demoFrame(c.id, 1), demoFrame(c.id, 1), 'Rejouable à l’identique');
  }
  assert.equal(createPractice('constructor'), null);
});

test('#411 terrain du 28/12 : prise en charge exclusive, T1→T3→T6, reprise, libération confirmée', async () => {
  const { createPractice } = await load('practice-engine.mjs');
  const p = createPractice('service'), other = () => p.view().mirrors[0].text;
  assert.equal(p.act('install'), false, 'Pas d’installation sans prise en charge');
  drive(p, ['accompany']); assert.match(other(), /autre poste accompagne/);
  drive(p, ['change', 'table-3', 'reload']); assert.deepEqual(p.view().actions.map(a => a.id), ['resume']);
  drive(p, ['resume', 'change', 'table-6', 'install']); assert.match(other(), /table 6/);
  assert.ok(!p.view().actions.some(a => a.id === 'change'), 'Plus de changement une fois installé');
  drive(p, ['release', 'stay']); assert.equal(p.done, false); assert.match(other(), /Installé/);
  drive(p, ['release', 'left']); assert.match(p.view().text, /T1 → T3 → T6/);
  const hidden = createPractice('service', { allergies: false }).view(); assert.doesNotMatch(JSON.stringify(hidden), /Fruits à coque/);
});

test('#411 rangs facultatifs, allergies explicites, association unique avec ou sans QR code', async () => {
  const { createPractice } = await load('practice-engine.mjs');
  const off = createPractice('setup'); drive(off, ['server', 'pin', 'ranks-off']);
  assert.match(off.view().mirrors[0].text, /Aucune table/, 'Sans rang : rien d’ouvert par défaut'); assert.match(off.view().mirrors[1].text, /Masquées/);
  drive(off, ['whole', 'allergies']); assert.match(off.view().mirrors[0].text, /Tout le service/); drive(off, ['rights-ok', 'code']); assert.equal(off.done, true);
  const on = createPractice('setup'); drive(on, ['host', 'pin', 'ranks-on']); assert.match(on.view().mirrors[0].text, /son rang/); assert.equal(on.act('whole'), false);
  drive(on, ['rights-ok', 'qr']); assert.equal(on.done, true);
});

test('#411 créneaux, capacité ouverte et coupure : aucun résultat supposé', async () => {
  const { createPractice } = await load('practice-engine.mjs');
  const r = createPractice('reception'); for (const id of ['slot-19:00', 'slot-20:30', 'confirm']) assert.equal(r.act(id), false, id);
  drive(r, ['slot-19:30', 'more', 'more', 'more']); assert.match(r.view().say, /n’accueille pas 5/); assert.equal(r.act('confirm'), false);
  assert.ok(!r.view().actions.some(a => /table|install|libér/i.test(a.label)), 'La Réception ne touche pas aux tables');
  const rooms = createPractice('rooms'); assert.ok(rooms.view().facts.includes('76 places ouvertes')); drive(rooms, ['reserve-1']); assert.ok(rooms.view().facts.includes('56 places ouvertes') && rooms.view().facts.includes('76 places physiques'));
  drive(rooms, ['closed-2']); assert.match(rooms.view().mirrors[2].text, /Ouverte/);
  const net = createPractice('incident'); drive(net, ['cut', 'try']); assert.match(net.view().mirrors[0].text, /attendu/); assert.equal(net.done, false); assert.equal(net.act('install'), false); drive(net, ['back']); assert.equal(net.act('install'), false, 'Reprise avant installation');
});

test('#411 métiers : la Réception ne voit que le sien ; rien de futur n’est annoncé disponible', async () => {
  const c = await load('learning-content.mjs'), { SCENARIOS } = await load('practice-engine.mjs');
  assert.deepEqual(c.jobsFor('reception'), ['reception']); assert.equal(c.canPresentDemo('reception'), false); assert.deepEqual(c.jobsFor('creator'), []);
  assert.deepEqual(c.jobsFor('restaurant'), ['responsable', 'accueil', 'serveur', 'reception']);
  const all = { employees: true, rooms: true, escort: true, liveFloor: true, express: true };
  for (const id of ['stationPassage', 'stationRooms', 'newScreens']) assert.equal(c.lessonStatus(id, all), 'activation');
  assert.equal(c.lessonStatus('escort', {}), 'activation'); assert.equal(c.lessonStatus('escort', all), 'ready');
  for (const [id, job] of Object.entries(c.JOBS)) {
    for (const l of [...job.quick, ...job.deep]) { assert.ok(c.LESSONS[l], l); assert.ok(!c.LESSONS[l].soon, `${id}: ${l} n’est pas une promesse`); }
    for (const l of job.soon) assert.equal(c.LESSONS[l].soon, true); for (const p of job.practices) assert.ok(SCENARIOS[p].jobs.includes(id), `${id}: ${p}`);
  }
  for (const l of Object.values(c.LESSONS)) { if (l.practice) assert.ok(SCENARIOS[l.practice]); if (l.guide) assert.ok(model.guides.some(g => g.id === l.guide)); }
});

test('#411 contrat employé proposé : les leçons suivent les droits, jamais plus', async () => {
  const { employeeLessons: f } = await load('learning-content.mjs');
  assert.deepEqual(f(), ['pin', 'ranks']); assert.deepEqual(f({ ranksEnabled: true, hasRank: false, wholeService: true, allergies: true }), ['pin', 'ranks'], 'Rang manquant');
  assert.ok(!f({ ranksEnabled: false, wholeService: true, escort: true, release: true }).includes('allergies'));
  assert.ok(!f({ ranksEnabled: false, wholeService: true, escort: true }).includes('ranks')); assert.ok(f({ ranksEnabled: true, hasRank: true, allergies: true }).includes('allergies'));
});

test('#411 progression : relue, reprise, bornée et sans donnée inattendue', async () => {
  const { readPlus, checklist } = await load('learning-content.mjs');
  for (const bad of [null, 'x', [], 3, { seen: [], tips: 'x', demo: -1, tipAt: 'Infinity' }]) { const p = readPlus(bad); assert.equal(p.demo, 0); assert.deepEqual(p.seen, {}); }
  const p = readPlus({ seen: { pin: true, x: 'Client 204', '<b>': true }, done: { service: true }, guest: 'Martin' });
  assert.deepEqual(p.seen, { pin: true }); assert.ok(!JSON.stringify(p).includes('Martin'));
  const c = checklist('accueil', p); assert.equal(c.done, 2); assert.equal(c.next.id, 'escort'); assert.equal(checklist('accueil', readPlus(JSON.parse(JSON.stringify(p)))).done, 2); assert.equal(checklist('inconnu', p), null);
});

test('#411 astuces : jamais pendant un travail, une par visite, espacées, désactivables', async () => {
  const { nextTip, TIPS, TIP_RULES } = await load('tips.mjs'), { readPlus } = await load('learning-content.mjs');
  const ctx = { role: 'restaurant', screen: 'tables', caps: { express: true }, now: 1e12, elapsed: TIP_RULES.firstAfter, idle: TIP_RULES.idle, keyboard: true }, plus = readPlus();
  assert.equal(nextTip(ctx, plus).id, 'two-options');
  for (const no of [{ busy: true }, { shown: true }, { offline: true }, { elapsed: 1 }, { idle: 1 }]) assert.equal(nextTip({ ...ctx, ...no }, plus), null, JSON.stringify(no));
  assert.equal(nextTip(ctx, { ...plus, tipsOff: true }), null); assert.equal(nextTip(ctx, { ...plus, tipAt: ctx.now - 1000 }), null);
  assert.notEqual(nextTip({ ...ctx, caps: {} }, plus).id, 'two-options', 'Fonction absente : pas d’astuce');
  assert.notEqual(nextTip(ctx, { ...plus, tips: { 'two-options': true } }).id, 'two-options');
  assert.equal(nextTip({ ...ctx, role: 'reception' }, plus).id, 'no-table'); assert.ok(TIPS.every(t => !t.roles.includes('reception') || !/Coup de feu|Live Floor/.test(t.text)));
});

test('#411 célébrations : chaque réussite, sans superposition, sans animation si refusée ou réduite', async () => {
  const { cheerFor, playConfetti, CHEER_INTERVAL } = await load('milestones.mjs'), { readPlus } = await load('learning-content.mjs');
  const plus = readPlus(), now = 1e12;
  const at = (kind, id, p = plus, o = {}) => cheerFor(kind, id, p, { now, ...o });
  for (const kind of ['practice', 'guide', 'discovery', 'mastered', 'visit']) assert.equal(at(kind, 'x'), 'party', kind);
  assert.equal(at('chapter', 'setup'), 'message'); assert.equal(at('client-installe', 'x'), null); assert.equal(at('constructor', 'x'), null);
  const seen = { ...plus, cheers: { 'practice-service': true, 'visit-livefloor': true } };
  assert.equal(at('practice', 'service', seen), 'message', 'Refaire : message sans confettis'); assert.equal(at('practice', 'rooms', seen), 'party', 'Chaque nouvel exercice est fêté'); assert.equal(at('visit', 'livefloor', seen), 'party', 'La visite se présente plusieurs fois');
  assert.equal(at('guide', 'x', { ...plus, cheerAt: now - 1000 }), 'message'); assert.equal(at('guide', 'x', { ...plus, cheerAt: now - CHEER_INTERVAL }), 'party');
  assert.equal(at('visit', 'x', { ...plus, cheersOff: true }), 'message'); assert.equal(at('visit', 'x', plus, { reducedMotion: true }), 'message');
  let called = 0; const win = { RestoUX: { celebrate: () => called++ }, matchMedia: () => ({ matches: true }) };
  assert.equal(playConfetti({}, { win, doc: {} }), false); assert.equal(called, 0); assert.equal(playConfetti({}, { win: { matchMedia: win.matchMedia }, doc: {} }), false, 'Poste sans pack : aucun effet, aucune erreur');
  assert.match(read('rm-ux-pack.js'), /celebrate: \(\) => \{ confetti\(\)/, 'La fonction existante reste la source'); assert.doesNotMatch(read('ui/learning/milestones.mjs'), /getContext/);
});

test('#411 espace Réception raccordé : guides propres, anciens écrans exclus, onglet Notifications jamais ouvert', () => {
  const ids = model.available('reception', { 'reception-space': true }).map(g => g.id);
  assert.deepEqual(ids, ['reception-help', 'space-first-steps', 'space-booking', 'space-availability', 'space-notifications']);
  assert.ok(!model.available('reception').some(g => g.id.startsWith('space-'))); assert.ok(!model.available('restaurant', { 'reception-space': true }).some(g => g.id.startsWith('space-')));
  assert.ok(model.guides.flatMap(g => g.steps).every(s => !s.pane || ['follow', 'book', 'availability'].includes(s.pane)));
});

test('#411 raccord facultatif : l’aide RM-016 reste entière si les nouveaux fichiers manquent', () => {
  const s = read('service-v3-tutorial.js');
  assert.match(s, /import\('\.\/ui\/learning\/learning-hub\.mjs/); assert.doesNotMatch(s, /^import /m); assert.match(s, /catch \{ sheet\.remove\(\); hub = null; \}/);
});

test('#411 la marque affichée dans l’aide est LiveFloor', () => {
  for (const f of ['service-v3-tutorial.js', 'service-v3-tutorial-model.js', 'service-v3-tutorial-training.js', ...[...integratedModules,'learning.css'].map(x => 'ui/learning/' + x)]) assert.doesNotMatch(read(f), /RestoManager/, f);
});
