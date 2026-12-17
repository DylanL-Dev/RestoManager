'use strict';
// RM-RELEASE-05-EMPLOYEE-UX — tests de composants sur fixtures fictives (sans DOM, sans réseau).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = import('../ui/employee/rm-employee-ui.mjs');
const fx = import('./fixtures/rm-employee-ui.fixtures.mjs');
const root = path.resolve(__dirname, '..');

test('les droits sont lus tels que fournis par le serveur, sans en fabriquer', async () => {
  const {readServerRights} = await ui; const {rights} = await fx;
  const server = readServerRights(rights.server);
  assert.deepEqual([...server.scopes], ['mine', 'all']);
  assert.equal(server.defaultScope, 'mine');
  assert.equal(server.canInstall, true);
  assert.equal(server.canEditLayout, false);
  assert.ok(Object.isFrozen(server));
  // Valeurs « vraies » mais non booléennes : refusées.
  const loose = readServerRights({scopes: ['all'], can: {accompany: 'true', install: 1, editLayout: {}}});
  assert.equal(loose.canAccompany, false); assert.equal(loose.canInstall, false); assert.equal(loose.canEditLayout, false);
  assert.equal(loose.readOnly, true);
  // Aucune charge utile : consultation, Tout seulement.
  for (const empty of [null, undefined, 'x', 42, {}]) {
    const r = readServerRights(empty);
    assert.deepEqual([...r.scopes], ['all']); assert.equal(r.readOnly, true);
  }
  // `mine` annoncé sans rang : ignoré. Le nom de rôle n'accorde rien.
  const noRank = readServerRights({roleLabel: 'Responsable de salle', scopes: ['mine', 'all'], defaultScope: 'mine'});
  assert.deepEqual([...noRank.scopes], ['all']); assert.equal(noRank.defaultScope, 'all'); assert.equal(noRank.canEditLayout, false);
  // Couleur de rang non hexadécimale : neutralisée.
  assert.equal(readServerRights({rank: {id: 'r', color: 'red;background:url(x)'}, scopes: ['mine']}).rankColor, '#e9b872');
});

test('filtre Mon rang / Tout selon les droits fournis', async () => {
  const {readServerRights, filterArrivals, scopeOptions} = await ui; const {rights, arrivals} = await fx;
  const lea = readServerRights(rights.server);
  assert.deepEqual(scopeOptions(lea).map(o => o.label), ['Mon rang', 'Tout']);
  const mine = filterArrivals(arrivals, 'mine', lea);
  assert.deepEqual(mine.visible.map(a => a.id), ['a1', 'a2', 'a5']);
  assert.equal(mine.hiddenCount, 2);
  assert.equal(filterArrivals(arrivals, 'all', lea).visible.length, 5);
  const resp = readServerRights(rights.manager);
  assert.deepEqual(scopeOptions(resp).map(o => o.id), ['all']);
  // Demander `mine` sans ce droit ne filtre rien.
  assert.equal(filterArrivals(arrivals, 'mine', resp).visible.length, 5);
  assert.equal(filterArrivals(null, 'mine', lea).visible.length, 0);
});

test('Disposition : tablette paysage et ordinateur seulement, et seulement si le serveur l’autorise', async () => {
  const {layoutForViewport, dispositionAvailable, readServerRights, DISPOSITION_LAYOUT_QUERY} = await ui; const {rights} = await fx;
  const cases = [[390, 844, 'phone'], [768, 1024, 'tablet-portrait'], [834, 1194, 'tablet-portrait'], [1024, 768, 'tablet-landscape'],
    [1180, 820, 'tablet-landscape'], [1280, 800, 'desktop'], [1440, 900, 'desktop'], [844, 390, 'phone'], [1024, 1366, 'tablet-portrait']];
  for (const [width, height, want] of cases) assert.equal(layoutForViewport({width, height}), want, `${width}×${height}`);
  const resp = readServerRights(rights.manager), lea = readServerRights(rights.server);
  assert.deepEqual(['phone', 'tablet-portrait', 'tablet-landscape', 'desktop'].map(l => dispositionAvailable(l, resp)), [false, false, true, true]);
  assert.equal(dispositionAvailable('desktop', lea), false);
  // Même requête que la Disposition plein écran du Live Floor.
  assert.ok(fs.readFileSync(path.join(root, 'rm-livefloor.js'), 'utf8').includes(`matchMedia('${DISPOSITION_LAYOUT_QUERY}')`));
});

test('PIN : chiffres en mémoire seulement, effacés après envoi, jamais exposés', async () => {
  const {createPinEntry, renderPinPad} = await ui;
  const seen = [];
  const entry = createPinEntry({length: 4, onSubmit: async pin => { seen.push(pin); return false; }});
  assert.equal(entry.press('a'), false); assert.equal(entry.press('12'), false);
  for (const d of '73') entry.press(d);
  assert.deepEqual({...entry.snapshot()}, {filled: 2, length: 4, complete: false, busy: false});
  assert.equal(JSON.stringify(entry.snapshot()).includes('7'), false);
  entry.erase(); entry.press('1'); entry.press('9');
  const last = entry.press('5');
  assert.equal(last, true);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(seen, ['7195']);
  assert.equal(entry.snapshot().filled, 0);
  assert.equal(entry.press('1'), true); entry.clear(); assert.equal(entry.snapshot().filled, 0);
  assert.equal(createPinEntry({length: 99}).length, 8); assert.equal(createPinEntry({length: 1}).length, 4);
  const html = renderPinPad({length: 4, filled: 2});
  assert.match(html, /2 chiffres saisis sur 4/);
  assert.doesNotMatch(html, /<input|autocomplete|type="password"/);
});

test('le module ne persiste rien et n’appelle aucun service', () => {
  const src = fs.readFileSync(path.join(root, 'ui/employee/rm-employee-ui.mjs'), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
  for (const banned of ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'caches.', 'fetch(', 'XMLHttpRequest', 'supabase', 'import ', 'navigator.credentials'])
    assert.equal(src.includes(banned), false, banned);
  const css = fs.readFileSync(path.join(root, 'ui/employee/rm-employee-ui.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // Toutes les règles sont sous .rmemp (aucun style global).
  for (const sel of css.replace(/@media[^{]+\{/g, '').match(/[^{}]+(?=\{)/g).map(s => s.trim()).filter(Boolean))
    for (const part of sel.split(',')) assert.match(part.trim(), /\.rmemp/, part);
});

test('rendu : profils, arrivées, accompagnement et coquille Service', async () => {
  const m = await ui; const {rights, arrivals, profiles} = await fx;
  const lea = m.readServerRights(rights.server), rec = m.readServerRights(rights.reception), resp = m.readServerRights(rights.manager);
  const picker = m.renderProfilePicker({profiles, selectedId: 'emp-hugo'});
  assert.equal((picker.match(/data-rmemp-action="pick-profile"/g) || []).length, 5);
  assert.match(picker, /aria-pressed="true"[^>]*>\s*<span class="rmemp-avatar"[^>]*>HD</);
  assert.match(m.renderProfilePicker({profiles: []}), /Aucun profil disponible/);
  // Échappement.
  assert.doesNotMatch(m.renderArrivalCard({id: 'x', name: '<img onerror=1>', pax: 2, time: '20:00'}, lea), /<img/);

  const list = m.renderArrivalsPanel({arrivals, rights: lea, scope: 'mine'});
  assert.match(list, /3 à installer/); assert.match(list, /2 autres arrivées hors de votre rang · voir Tout/);
  assert.match(list, /Passage sans réservation/);
  const ro = m.renderArrivalsPanel({arrivals, rights: rec, scope: 'all'});
  assert.match(ro, /Consultation · Réception hôtel/);
  assert.doesNotMatch(ro, /data-rmemp-action="(accompany|walk-in)"/);
  assert.match(ro, /Hugo l’accompagne · Accueil · tablette 2/);

  const acc = m.renderAccompanyPanel({arrival: arrivals[0], rights: lea});
  assert.match(acc, /Installer à T9/); assert.match(acc, /role="radiogroup"/);
  assert.match(m.renderAccompanyPanel({arrival: arrivals[0], rights: lea, choice: 't14'}), /Installer à T14/);
  const none = m.renderAccompanyPanel({arrival: arrivals[4], rights: lea});
  assert.doesNotMatch(none, /Installer à/); assert.match(none, /Aucune table compatible libre/); assert.match(none, /T10 \+ T11 vers 21:10/);
  assert.doesNotMatch(m.renderAccompanyPanel({arrival: arrivals[0], rights: m.readServerRights({...rights.server, can: {accompany: true}})}), /Installer à/);
  const conflict = m.renderAccompanyPanel({arrival: arrivals[0], rights: lea, error: {title: 'T9 vient d’être prise', text: 'Rien n’a été modifié.'}});
  assert.match(conflict, /role="alert"/);

  for (const layout of m.LAYOUTS) {
    const shell = m.renderServiceShell({layout, rights: resp, scope: 'all'});
    assert.equal(shell.includes('data-rmemp-action="disposition"'), layout === 'tablet-landscape' || layout === 'desktop', layout);
    assert.match(shell, /data-rmemp-action="exit-fullscreen"/);
  }
  assert.match(m.renderServiceShell({layout: 'phone', rights: lea, scope: 'mine'}), /data-scope="mine" aria-pressed="true"/);
  assert.match(m.renderScopeFilter(resp, 'all'), /Tout le service/);
});
