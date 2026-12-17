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
  // Aucun périmètre valide : aucun dossier ni action.
  for (const empty of [null, undefined, 'x', 42, {}, {scopes:['mine'],can:{install:true}}]) {
    const r = readServerRights(empty);
    assert.deepEqual([...r.scopes], []); assert.equal(r.defaultScope,null); assert.equal(r.readOnly,true); assert.equal(r.canInstall,false);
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
  assert.deepEqual(mine.visible.map(a => a.id), ['a1', 'a2']);
  assert.equal(mine.hiddenCount, 3);
  assert.equal(filterArrivals(arrivals, 'all', lea).visible.length, 5);
  const resp = readServerRights(rights.manager);
  assert.deepEqual(scopeOptions(resp).map(o => o.id), ['all']);
  // Un périmètre non accordé ne fournit aucune donnée.
  assert.deepEqual(filterArrivals(arrivals, 'mine', resp), {visible:[],hiddenCount:0});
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
  assert.match(list, /2 à installer/); assert.match(list, /3 autres arrivées hors de votre rang · voir Tout/);
  assert.match(list, /Passage sans réservation/);
  const ro = m.renderArrivalsPanel({arrivals, rights: rec, scope: 'all'});
  assert.match(ro, /Consultation · Réception hôtel/);
  assert.doesNotMatch(ro, /data-rmemp-action="(accompany|walk-in)"/);
  assert.match(ro, /Hugo l’accompagne · Accueil · tablette 2/);

  const acc = m.renderAccompanyPanel({arrival: arrivals[0], rights: lea});
  assert.match(acc, /Installer à T9/); assert.match(acc, /role="radiogroup"/);
  assert.match(m.renderAccompanyPanel({arrival: arrivals[0], rights: lea, choice: 't14'}), /Installer à T14/);
  const none = m.renderAccompanyPanel({arrival: arrivals[4], rights: lea, scope:'all'});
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

test('un serveur Mon rang seul ne voit ni autres rangs, ni dossiers non classés, ni leur nombre', async () => {
  const m = await ui; const {rights, arrivals} = await fx;
  const mine = m.readServerRights({...rights.server, scopes: ['mine']});
  assert.deepEqual(m.filterArrivals(arrivals, 'all', mine), {visible: [], hiddenCount: 0});
  assert.deepEqual(m.filterArrivals(arrivals, 'mine', mine), {visible: arrivals.slice(0, 2), hiddenCount: 0});
  assert.doesNotMatch(m.renderArrivalsPanel({arrivals, rights: mine, scope: 'mine'}), /voir Tout|hors de votre rang|Groupe Fictif|Client démo/);
  const none = m.readServerRights();
  assert.doesNotMatch(m.renderArrivalsPanel({arrivals, rights: none, scope: 'all'}), /Famille Exemple|Groupe Fictif|Passage sans réservation/);
  assert.doesNotMatch(m.renderAccompanyPanel({arrival: arrivals[2], rights: mine}), /Client démo|data-rmemp-action="(choose|install|pick-on-plan|keep-waiting)"/);
  assert.doesNotMatch(m.renderAccompanyPanel({arrival: arrivals[2], rights: m.readServerRights(rights.server)}), /Client démo/);
  assert.doesNotMatch(m.renderServiceShell({rights: none, scope: 'all', planHtml: 'PLAN-FICTIF', panelHtml: 'PANNEAU-FICTIF'}), /PLAN-FICTIF|PANNEAU-FICTIF/);
});

function pinHost() {
  const hostEvents = new Map(), docEvents = new Map(), windowEvents = new Map();
  const events = map => ({addEventListener: (key, fn) => map.set(key, fn), removeEventListener: key => map.delete(key)});
  const doc = {...events(docEvents), defaultView: events(windowEvents), visibilityState: 'visible'};
  return {host: {...events(hostEvents), ownerDocument: doc, contains: () => false, querySelector: () => null},
    hostEvents, docEvents, windowEvents, doc};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('PIN : Annuler, page masquée, page quittée et destroy invalident la réponse en cours', async () => {
  const {mountPinPad} = await ui;
  for (const action of ['cancel', 'hidden', 'pagehide', 'destroy']) {
    const {host, hostEvents, docEvents, windowEvents, doc} = pinHost();
    let settle, successes = 0, cancels = 0, verifies = 0;
    const widget = mountPinPad(host, {
      verify: () => { verifies++; return new Promise(resolve => { settle = resolve; }); },
      onSuccess: () => successes++, onCancel: () => cancels++
    });
    for (const digit of '2486') widget.entry.press(digit);
    if (action === 'cancel') hostEvents.get('keydown')({key: 'Escape'});
    if (action === 'hidden') { doc.visibilityState = 'hidden'; docEvents.get('visibilitychange')(); }
    if (action === 'pagehide') windowEvents.get('pagehide')();
    if (action === 'destroy') widget.destroy();
    assert.equal(widget.entry.snapshot().filled, 0, action);
    assert.equal(widget.entry.press('1'), false, action);
    assert.equal(verifies, 1, action);
    settle({ok: true}); await tick();
    assert.equal(successes, 0, action);
    assert.equal(cancels, action === 'cancel' ? 1 : 0, action);
    widget.destroy();
  }
});

test('PIN : un refus reste générique et une tentative indépendante reste possible', async () => {
  const {mountPinPad} = await ui;
  const {host} = pinHost();
  let calls = 0, successful = 0;
  const widget = mountPinPad(host, {verify: async () => {
    if (++calls === 1) throw new Error('DÉTAIL-SENSIBLE-FICTIF');
    if (calls === 2) return {ok:false, message:'DÉTAIL-SENSIBLE-FICTIF'};
    return {ok:true};
  }, onSuccess: () => successful++});
  for (const digit of '2486') widget.entry.press(digit);
  await tick();
  assert.match(host.innerHTML, /Vérification indisponible/);
  assert.doesNotMatch(host.innerHTML, /DÉTAIL-SENSIBLE-FICTIF/);
  assert.equal(widget.entry.snapshot().busy, false);
  for (const digit of '6248') widget.entry.press(digit);
  await tick();
  assert.match(host.innerHTML, /Code incorrect/);
  assert.doesNotMatch(host.innerHTML, /DÉTAIL-SENSIBLE-FICTIF/);
  for (const digit of '4268') widget.entry.press(digit);
  await tick();
  assert.equal(successful, 1);
});

test('Passage sans place : horaire indicatif uniquement, aucun ajout en attente', async () => {
  const m = await ui;
  const arrival = {id: 'passage-test', name: 'Fictif', walkIn: true, rankIds: ['rank-test'], proposals: [], next: '21:10'};
  const staff = m.readServerRights({scopes: ['all'], can: {accompany: true, install: true, walkIn: true}});
  const readOnly = m.readServerRights({scopes: ['all']});
  const html = m.renderAccompanyPanel({arrival, rights: staff});
  assert.match(html, /21:10 \(indicatif\)/);
  assert.doesNotMatch(html, /Ajouter en attente|data-rmemp-action="(keep-waiting|install)"/);
  assert.doesNotMatch(m.renderAccompanyPanel({arrival, rights: readOnly}), /data-rmemp-action="(keep-waiting|install|pick-on-plan)"/);
});
