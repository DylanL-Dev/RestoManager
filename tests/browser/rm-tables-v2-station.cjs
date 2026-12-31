'use strict';
// RM-TABLES-UX — vraie page employee-station.html, drapeau servi à « on », passerelle fictive en mémoire.
// Deux employés, un responsable qui change les droits, aucun réseau distant, aucune donnée réelle.
// Lancer : node tests/browser/rm-tables-v2-station.cjs [filtre]   (captures si BROWSER_ARTIFACTS est défini)
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { ASSETS } = require('../../scripts/build-rm366-station.cjs');
const root = path.resolve(__dirname, '../..'), allow = new Set(ASSETS), out = process.env.BROWSER_ARTIFACTS, only = process.argv[2] ?? '';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const POST = '1'.repeat(64), MIN = 60000, iso = t => new Date(t).toISOString();
const PEOPLE = { alpha: { id: 'alpha', displayName: 'Alpha', role: 'server' }, beta: { id: 'beta', displayName: 'Beta', role: 'server' } };
const RANK = { a: { id: 'rang-a', name: 'Rang A', color: '#168060' }, b: { id: 'rang-b', name: 'Rang B', color: '#805016' } };
const ALL = { accompany: true, install: true, release: true, reassign: true, allergies: true };

/** Une passerelle fictive par page : elle ne renvoie que la portée courante, comme le serveur. */
function gateway() {
  const base = Date.now(), G = {
    calls: [], sessions: new Map(), hold: null, seq: 0, down: false, state: 'open',
    access: { alpha: { rank: RANK.a, can: { ...ALL } }, beta: { rank: RANK.b, can: { ...ALL, allergies: false } } }, service: 'dinner',
    tables: [['t1', 'Table 1', 'main', 2, 'rang-a'], ['t2', 'Table 2', 'main', 4, 'rang-a'], ['t3', 'Table 3', 'main', 4, 'rang-a'], ['t21', 'Table 21', 'v', 4, 'rang-b']],
    rows: [['r1', 'Client Alpha', 't1', -5, 'confirmed', 'Noix'], ['r2', 'Client Assis', 't2', -30, 'seated', ''], ['r3', 'Client Dépassé', 't3', -100, 'seated', ''], ['r4', 'Client Beta', 't21', -5, 'confirmed', 'Sésame']]
      .map(([id, name, table, offset, status, allergy]) => ({ id, name, table, start: base + offset * MIN, status, allergy, version: id + '-1', claim: null })),
  };
  const view = token => {
    const who = G.sessions.get(token), a = G.access[who], all = a.scope === 'all', at = iso(Date.now());
    const tables = G.tables.filter(t => all || t[4] === a.rank?.id), ids = new Set(tables.map(t => t[0])), scoped = Boolean(all || a.rank);
    return { ok: true, at, escort_hold: 1, service: { day: iso(base).slice(0, 10), key: G.service, from: iso(base - 180 * MIN), to: iso(base + 180 * MIN) },
      rights: { workPolicy: 1, employeeId: who, displayName: PEOPLE[who].displayName, role: 'server', roleLabel: 'Serveur', rank: all ? null : a.rank ?? null, scopes: scoped ? [all ? 'all' : 'mine'] : [], defaultScope: scoped ? (all ? 'all' : 'mine') : null, can: a.can },
      tables: scoped ? tables.map(([id, label, room, seats]) => ({ id, label, room_id: room, room_name: room === 'main' ? 'Grande salle' : 'Véranda', seats })) : [],
      room_states: G.rooms === 'absent' ? undefined : { day: iso(base).slice(0, 10), key: G.service, observedAt: G.rooms === 'périmé' ? iso(Date.now() - 60000) : at, rooms: [...new Set(tables.map(t => t[2]))].map(id => ({ room_id: id, state: id === 'main' ? G.state : 'open', active: true })) },
      reservations: scoped ? G.rows.filter(r => ids.has(r.table)).map(r => ({ id: r.id, guest_name: r.name, hotel_room: null, party_size: 2, starts_at: iso(r.start), ends_at: iso(r.start + 90 * MIN), seated_at: r.status === 'seated' ? iso(r.start) : null, status: r.status, version: r.version, table_ids: [r.table], walkin_type: null,
        service_notes: a.can.allergies && r.allergy ? 'ALLERGIES À VÉRIFIER : ' + r.allergy : '', claimed: r.claim !== null, own_claim: r.claim === token })) : [],
      plan: null, links: [], counts: { waiting: 1, seated: 1 }, notifications: [] };
  };
  G.answer = async body => {
    G.calls.push([body.operation, body.action ?? null, body.reservation ?? null, G.sessions.get(body.session) ?? null]);
    if (G.down) return null;
    if (body.post !== POST) return { ok: false, code: 'denied' };
    if (body.operation === 'profiles') return { ok: true, profiles: Object.values(PEOPLE).map(p => ({ ...p, locked: false })) };
    if (body.operation === 'open') { const token = String(++G.seq).padStart(64, '0'); G.sessions.set(token, body.employee); return { ok: true, session: { token } }; }
    if (body.operation === 'close') { G.sessions.delete(body.session); return { ok: true }; }
    if (!G.sessions.has(body.session)) return { ok: false, code: 'denied' };
    if (body.operation === 'snapshot') { const value = view(body.session); if (G.gate) await G.gate; return value; }
    if (body.operation === 'action') {
      const row = G.rows.find(r => r.id === body.reservation), can = G.access[G.sessions.get(body.session)].can;
      if (!row || row.version !== body.version || can[{ 'cancel-claim': 'accompany' }[body.action] ?? body.action] !== true) return { ok: false, code: 'conflict' };
      if (body.action === 'accompany' && !row.claim) { row.claim = body.session; return { ok: true }; }
      if (body.action === 'install' && row.claim === body.session) { row.claim = null; row.status = 'seated'; return { ok: true }; }
      if (body.action === 'release' && row.status === 'seated') { row.status = 'released'; return { ok: true }; }
    }
    return { ok: false, code: 'conflict' };
  };
  return G;
}
// Adresse exacte du poste DEV, exigée par la projection des salles #384. Tout est intercepté et le navigateur ne résout aucun nom : rien ne sort.
const ORIGIN = 'https://restomanager-employee-qa-dev.onrender.com', NATIVE = 'https://livefloor-employee-dev.onrender.com', API = 'https://lykoybacslvmhtzftqsf.supabase.co'; let local = '';
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (req.method !== 'GET' || !allow.has(file)) return res.writeHead(404).end(); // rien hors du paquet du poste
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(fs.readFileSync(path.join(root, file)));
});

async function open(browser, origin, { width = 820, height = 1180, theme = 'light', flag = 'on', broken = null, motion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1300, serviceWorkers: 'block', colorScheme: theme, reducedMotion: motion, timezoneId: 'Europe/Paris' });
  const G = gateway(), page = await context.newPage(), errors = [], files = []; page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === API && url.pathname === '/functions/v1/rm-employee') { if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS }); const value = await G.answer(route.request().postDataJSON()); return value ? route.fulfill({ json: value, headers: CORS }).catch(() => {}) : route.abort().catch(() => {}); }
    if (url.origin !== origin) return route.abort();
    files.push(url.pathname);
    if (broken && url.pathname.endsWith(broken)) return route.fulfill({ status: 404 });
    const response = await route.fetch({ url: local + url.pathname + url.search });
    if (url.pathname !== '/employee-station.html') return route.fulfill({ response });
    const body = await response.text(), off = 'name="rm-employee-tables-v2" content="off"';
    assert.ok(body.includes(off), 'livré OFF');
    return route.fulfill({ response, body: body.replace(off, off.replace('off"', flag + '"')) });
  });
  await context.addInitScript(([post, theme]) => { localStorage.setItem('restomanager.employee.post', post); localStorage.setItem('restomanager.employee.theme', theme); }, [POST, theme]);
  await page.goto(origin + '/employee-station.html');
  return { G, page, files, context, done: async () => { assert.deepEqual(errors, []); await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close(); } };
}
async function login(page, name) {
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.locator('.rmemp-keys [data-rmemp-action="pin-digit"]').first().waitFor();
  for (const digit of '4826') await page.keyboard.press(digit);
  await page.locator('[data-rmemp-action="switch-user"]').first().waitFor();
}
const enter = async page => { await page.getByRole('button', { name: 'Ouvrir les tables', exact: true }).click(); await page.locator('.rmtv-tb').first().waitFor(); };
const text = page => page.locator('.rmtv-station').innerText();
const html = page => page.evaluate(() => document.body.innerHTML);
const gone = page => page.waitForFunction(() => !document.querySelector('.rmtv-station') && !document.getElementById('employeeRoot').hidden);
const count = (G, op) => G.calls.filter(c => c[0] === op).length;

const scenarios = {
  async 'drapeau OFF'(b, o) {
    const { page, files, done } = await open(b, o, { flag: 'off' });
    await login(page, 'Alpha'); await page.getByRole('button', { name: 'Ouvrir le plan Live Floor' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Ouvrir les tables' }).count(), 0);
    assert.equal(files.some(f => f.includes('tables-v2')), false, 'aucun fichier chargé');
    await done();
  },
  async 'rang, droits et repli'(b, o) {
    const { G, page, done } = await open(b, o);
    await login(page, 'Alpha'); await enter(page);
    assert.match(await text(page), /Alpha[\s\S]*Rang A[\s\S]*Allergie : Noix/); assert.doesNotMatch(await html(page), /Client Beta|Sésame/);
    assert.equal(await page.locator('#employeeRoot').isVisible(), false);
    // Allergies retirées : disparaissent, la fiche aussi, sans rechargement.
    await page.locator('[data-key="open-t1"]').click(); G.access.alpha.can.allergies = false;
    await gone(page); assert.doesNotMatch(await html(page), /Noix/);
    await enter(page); assert.match(await text(page), /allergies ne s’affichent pas/);
    // Renfort sur un autre rang : l'ancien rang quitte la page.
    G.access.alpha.rank = RANK.b; await gone(page); assert.doesNotMatch(await html(page), /Client Alpha/);
    await enter(page); assert.match(await text(page), /Rang B[\s\S]*Client Beta/); assert.doesNotMatch(await html(page), /Client Alpha|Sésame/);
    // Rangs OFF : service entier, seulement projeté par le serveur, sans capacité ni administration.
    G.access.alpha.scope = 'all'; await gone(page); await enter(page);
    assert.match(await text(page), /Tout le service/); assert.doesNotMatch(await text(page), /Capacité|places libres|Gestion/);
    // Changement de service, puis de salle ouverte.
    G.service = 'lunch'; await gone(page); await enter(page);
    G.state = 'reserve'; await page.locator('.rmtv-station').getByText('en réserve').first().waitFor();
    // Plus aucun périmètre : message actuel du poste, jamais monté.
    G.access.alpha = { rank: null, can: {} }; await gone(page);
    await page.getByText(/périmètre de service reste à définir/).waitFor(); assert.equal(await page.getByRole('button', { name: 'Ouvrir les tables' }).count(), 0);
    assert.doesNotMatch(await html(page), /Client (Alpha|Beta|Assis)/);
    await done();
  },
  async 'deux comptes et même personne'(b, o) {
    const { G, page, done } = await open(b, o);
    await login(page, 'Alpha'); await enter(page); await page.locator('[data-key="open-t1"]').click();
    // Réponse retenue, verrouillage, puis arrivée de Beta : la réponse d'Alpha n'apparaît jamais.
    let free; const before = count(G, 'snapshot'); G.gate = new Promise(r => { free = r; });
    while (count(G, 'snapshot') === before) await page.waitForTimeout(50);
    await page.keyboard.press('Alt+KeyV'); await gone(page); assert.doesNotMatch(await html(page), /Client Alpha|Noix/);
    await page.getByRole('button', { name: /Changer de profil|Retour|Changer/ }).first().click();
    G.gate = null; free(); await login(page, 'Beta'); await enter(page);
    await page.waitForTimeout(400); assert.match(await text(page), /Beta[\s\S]*Rang B[\s\S]*Client Beta/); assert.doesNotMatch(await html(page), /Client Alpha|Noix|Sésame/);
    // Même personne, même portée, nouvelle session : recherche et fiche ne survivent pas.
    await page.locator('input[name="query"]').fill('Beta'); await page.keyboard.press('Alt+KeyV'); await gone(page);
    await page.locator('.rmemp-keys [data-rmemp-action="pin-digit"]').first().waitFor(); for (const d of '4826') await page.keyboard.press(d);
    await enter(page); assert.equal(await page.locator('input[name="query"]').inputValue(), '');
    // Autre onglet qui change d'utilisateur : tout est retiré aussitôt.
    await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'restomanager.employee.switch' }))); await gone(page); assert.doesNotMatch(await html(page), /Client Beta/);
    // Rechargement : jamais rouvert tout seul.
    await login(page, 'Beta'); await enter(page); await page.reload(); await page.getByRole('button', { name: 'Ouvrir les tables' }).waitFor(); assert.equal(await page.locator('.rmtv-station').count(), 0);
    await done();
  },
  // Le poste natif reçoit désormais la projection via #420. Vérifier le contrat positif et l'absence de projection sur ce même poste.
  async 'adresse actuelle du poste'(b) { for (const view of [{ width: 390, height: 844, theme: 'dark' }, { width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900, theme: 'dark' }]) {
    const { G, page, done } = await open(b, NATIVE, view); G.tables.push(['t4', 'Table 4', 'main', 2, 'rang-a']); G.state = 'reserve';
    await login(page, 'Alpha'); await enter(page);
    const panel = page.locator('.rmtv-station');
    await panel.locator('.rmtv-st').getByText('En réserve', { exact: true }).first().waitFor();
    assert.equal(await panel.locator('[data-rooms-unverified]').count(), 0);
    assert.match(await text(page), /Client Assis/);
    G.rooms = 'absent'; await panel.locator('[data-rooms-unverified]').waitFor();
    const t = await text(page); assert.match(t, /État à vérifier[\s\S]*Non confirmée/); assert.doesNotMatch(t, /\bLibre\b|Disponible|Salle ouverte/); assert.match(t, /Client Assis/);
    assert.equal(await page.locator('.rmtv-station [data-id="accompany"], .rmtv-station [data-id="install"], .rmtv-station [data-id="walk-in"]').count(), 0); assert.equal(await page.locator('.rmtv-tb [data-id="check-departure"]').count(), 1);
    // La police dépend de l'appareil : vérifié avec celle de la page, puis avec une plus large.
    for (const wide of [false, true]) { if (wide) await page.addStyleTag({ content: '.rmtv *{letter-spacing:.06em!important}' }); assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('.rmtv-tb .rmtv-st, .rmtv-tb h3, .rmtv-tb[data-state=unknown] .rmtv-open')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)]), [0], 'libellés entiers' + (wide ? ', police large' : '')); }
    if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `station-non-attestee-${view.width}-${view.theme ?? 'light'}.png`) }); }
    // Après rétablissement de la projection ouverte, l'ancienne interface garde ses gestes.
    G.rooms = null; G.state = 'open'; await panel.locator('.rmtv-tb[data-card="t4"][data-state="free"] .rmtv-st').getByText('Libre', { exact: true }).waitFor();
    assert.equal(await panel.locator('[data-rooms-unverified]').count(), 0);
    await page.getByRole('button', { name: 'Retour au service' }).click(); await gone(page); await page.getByRole('button', { name: 'Je l’accompagne', exact: true }).click(); await page.getByRole('button', { name: 'Installer à Table 1', exact: true }).waitFor();
    await done();
  } },
  async 'projection absente, périmée, rétablie'(b, o) {
    const { G, page, done } = await open(b, o); G.tables.push(['t4', 'Table 4', 'main', 2, 'rang-a']); const act = id => page.locator(`.rmtv-tb [data-id="${id}"]`), S = page.locator('.rmtv-station'), writes = () => G.calls.filter(c => c[0] === 'action').length;
    await login(page, 'Alpha'); await enter(page); await S.getByText('Disponible').first().waitFor(); await act('accompany').first().waitFor();
    for (const mode of ['absent', 'périmé']) {
      G.rooms = mode; await S.locator('[data-rooms-unverified]').waitFor(); assert.equal(await S.getByText('Disponible', { exact: true }).count(), 0, mode); assert.equal(await act('accompany').count(), 0, mode);
      G.rooms = null; await S.getByText('Disponible').first().waitFor(); await act('accompany').first().waitFor();
    }
    // Projection perdue entre l'affichage et l'appui : la relecture arrête le geste.
    G.rooms = 'absent'; await act('accompany').first().click(); await S.locator('[data-rooms-unverified]').waitFor(); await page.waitForTimeout(300); assert.equal(writes(), 0); assert.equal(await S.count(), 1);
    // Trois états distincts, client promis visible.
    G.rooms = null; for (const [state, label] of [['reserve', 'En réserve'], ['closed', 'Fermée'], ['open', 'Libre']]) { G.state = state; await S.locator('.rmtv-st').getByText(label, { exact: true }).first().waitFor(); assert.match(await text(page), /Client Alpha/); }
    // Autre compte pendant une projection absente : rien d'Alpha, toujours fermé.
    G.rooms = 'absent'; await page.keyboard.press('Alt+KeyV'); await gone(page); await page.getByRole('button', { name: /Changer/ }).first().click(); await login(page, 'Beta'); await enter(page); await S.locator('[data-rooms-unverified]').waitFor(); assert.doesNotMatch(await html(page), /Client Alpha|Noix/);
    await done();
  },
  async 'réseau perdu'(b, o) {
    const { G, page, context, done } = await open(b, o);
    await login(page, 'Alpha'); await enter(page);
    await context.setOffline(true); await gone(page); assert.doesNotMatch(await html(page), /Client Alpha|Noix/);
    await context.setOffline(false); await enter(page);
    // Réponse qui tarde, sans événement : données masquées avant 7 s, puis écran retiré.
    G.gate = new Promise(() => {}); await page.locator('.rmtv[data-status="waiting"], body:not(:has(.rmtv-station))').first().waitFor({ timeout: 7500 }); assert.doesNotMatch(await page.locator('.rmtv-station').innerHTML().catch(() => ''), /Client Alpha|Noix/);
    await gone(page).catch(() => assert.fail('écran retiré après échec')); assert.doesNotMatch(await html(page), /Client Alpha/);
    G.gate = null; await enter(page); G.down = true; await gone(page); assert.doesNotMatch(await html(page), /Client Alpha/);
    await done();
  },
  async 'actions existantes'(b, o) {
    const { G, page, done } = await open(b, o); const writes = () => G.calls.filter(c => c[0] === 'action').map(c => c.slice(1));
    await login(page, 'Alpha'); await enter(page);
    const act = id => page.locator(`.rmtv-tb [data-id="${id}"]`).first();
    // Double appui : une relecture puis une seule prise en charge.
    await page.evaluate(() => { const e = document.querySelector('.rmtv-tb [data-id="accompany"]'); e.click(); e.click(); });
    await page.getByRole('button', { name: 'Installer à Table 1', exact: true }).waitFor(); assert.deepEqual(writes(), [['accompany', 'r1', 'alpha']]);
    // Reprise de sa propre prise en charge : aucune nouvelle écriture, installation confirmée dans le panneau actuel.
    await enter(page); assert.match(await text(page), /Vous accompagnez/); await act('install').click();
    await page.getByRole('button', { name: 'Installer à Table 1', exact: true }).waitFor(); assert.equal(writes().length, 1);
    // Prise par un autre poste : jamais de prénom inventé, aucun geste.
    G.rows[0].claim = 'autre'; await enter(page); await page.locator('.rmtv-station').getByText('Un autre poste accompagne').first().waitFor();
    assert.equal(await act('install').count(), 0); assert.equal(await act('accompany').count(), 0);
    // Pris ailleurs entre l'affichage et l'appui : la relecture l'arrête avant toute écriture.
    G.rows[0].claim = null; await act('accompany').waitFor(); G.rows[0].claim = 'autre'; await act('accompany').click(); await page.locator('.rmtv-station').getByText('Un autre poste accompagne').first().waitFor(); assert.equal(writes().length, 1);
    // Départ : seulement la demande de confirmation actuelle, rien n'est libéré tout seul.
    await act('check-departure').click(); await page.getByRole('button', { name: 'Confirmer le départ', exact: true }).waitFor(); assert.equal(G.rows[2].status, 'seated'); assert.equal(writes().length, 1);
    // Droit retiré au moment du clic : aucune confirmation ne s'ouvre.
    await enter(page); G.access.alpha.can.release = false; await act('check-departure').click(); await gone(page);
    assert.equal(await page.getByRole('button', { name: 'Confirmer le départ' }).count(), 0); assert.equal(writes().length, 1);
    await done();
  },
};
for (const broken of ['tables-station.mjs', 'tables-view.mjs', 'tables-v2.css']) scenarios['fichier illisible ' + broken] = async (b, o) => {
  const { page, done } = await open(b, o, { broken }); await login(page, 'Alpha'); await page.getByRole('button', { name: 'Ouvrir les tables' }).click();
  await page.getByText(/Utilisez le plan/).waitFor(); await page.getByRole('button', { name: 'Ouvrir le plan Live Floor' }).click(); await page.locator('#rmLiveFloor').waitFor();
  assert.equal(await page.locator('.rmtv-station').count(), 0); await done();
};
// Live Floor est partagé avec le Restaurant : sur le poste, ni Gestion, ni Coup de feu, ni cloche, ni simulation.
for (const [name, width, height] of [['telephone', 390, 844], ['tablette', 820, 1180], ['pc', 1440, 900]]) scenarios[`plan partagé ${name}`] = async (b, o) => {
  const { G, page, done } = await open(b, o, { width, height }); await login(page, 'Alpha');
  await page.getByRole('button', { name: 'Ouvrir le plan Live Floor' }).click(); const floor = page.locator('#rmLiveFloor'); await floor.locator('#plan [data-id]').first().waitFor();
  const forbidden = async label => { for (const s of ['[data-page]', '[data-nav=rush]', '[data-nav=edit]', '#bellBtn', '[data-sp=source]', '[data-sp=manage]', '[data-sp=edit]', '[data-sp=rooms]', '[data-sp=bell]', '[data-prof]']) assert.equal(await floor.locator(s + ':visible').count(), 0, `${label} ${s}`); };
  await floor.locator('#meBtn').click(); await forbidden('menu'); assert.match(await floor.locator('#meBtn').getAttribute('aria-label'), /Serveur/); await page.keyboard.press('Escape');
  await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); await floor.locator('#meBtn').click(); await forbidden('plein écran'); await page.keyboard.press('Escape'); await floor.locator('#fullExit').click();
  await floor.locator('[data-nav=quit]').filter({ hasText: 'Retour au poste' }).click(); await floor.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Ouvrir le plan Live Floor' }).waitFor(); assert.deepEqual(G.calls.filter(c => c[0] === 'action'), [], 'aucune écriture'); await done();
};
for (const [name, width, height] of [['telephone', 390, 844], ['telephone-paysage', 844, 390], ['tablette', 820, 1180], ['pc', 1440, 900]]) for (const theme of ['light', 'dark']) scenarios[`format ${name} ${theme}`] = async (b, o) => {
  const { page, done } = await open(b, o, { width, height, theme, motion: theme === 'dark' ? 'no-preference' : 'reduce' });
  await login(page, 'Alpha'); await enter(page); await page.waitForTimeout(500);
  const bad = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('.rmtv-station button:not(.rmtv-open)')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map(e => e.textContent) }));
  assert.deepEqual(bad, { overflow: 0, small: [] });
  if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `station-${name}-${theme}.png`) }); }
  await page.locator('[data-act="full"]').click(); await page.locator('[data-act="full"][aria-pressed="true"]').waitFor(); await page.locator('[data-act="full"]').click(); await page.locator('[data-act="full"][aria-pressed="false"]').waitFor();
  await page.getByRole('button', { name: 'Retour au service' }).click(); await gone(page);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Ouvrir les tables', 'focus rendu'); await done();
};

(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = ORIGIN; local = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const jobs = Object.entries(scenarios).filter(([n]) => n.includes(only)), total = jobs.length; let passed = 0;
    const worker = async () => { for (let job; (job = jobs.shift());) { try { await job[1](browser, origin); passed++; console.log('PASS ' + job[0]); } catch (error) { process.exitCode = 1; console.error('FAIL ' + job[0], error); } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    console.log(`rm-tables-v2-station browser: ${passed}/${total} passed`); if (!total) process.exitCode = 1;
  } catch (error) { console.error(error); process.exitCode = 1; } finally { await browser?.close(); server.close(); }
})();
