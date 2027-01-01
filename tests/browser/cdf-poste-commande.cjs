'use strict';
// LF-CDF-01 A2 — Poste de commande Coup de feu, banc d'essai local (données fictives, 186 couverts).
// Vérifie : rendu aux formats demandés et en rotation, thèmes, zoom 200 %, cibles ≥ 44 px, heures
// sans rupture, absence de débordement, clavier/focus (tiroir, confirmation), départ constaté
// (ticket à l'ouverture, attente sans faux succès, résultat à vérifier, annulation sur reçu),
// lecture seule, chargement/vide/recherche, droits salarié, axe-core.
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande');
const axeSource = fs.readFileSync(path.join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const TYPES = {'.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css'};
fs.mkdirSync(out, {recursive: true});

const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'content-type': TYPES[path.extname(file)] || 'application/octet-stream'});
  fs.createReadStream(file).pipe(res);
});

let base, browser, failures = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok - ${name}`); }
  catch (error) { failures++; results.push(`not ok - ${name}\n  ${String(error.stack || error).split('\n').slice(0, 14).join('\n  ')}`); }
}
async function open(query = '', viewport = {width: 1440, height: 900}) {
  const page = await browser.newPage({viewport});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${base}/tests/fixtures/cdf-view-bench.html?${query}`);
  await page.waitForFunction(() => window.__benchReady === true);
  page.errors = errors;
  return page;
}
/** Contrôles de mise en page communs : débordement, cibles, heures sur une ligne. */
async function layoutAudit(page) {
  return page.evaluate(() => {
    const root = document.getElementById('cdf-root');
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const small = [...root.querySelectorAll('button,a,input')].filter(el => {
      if (el.closest('dialog:not([open])') || el.classList.contains('skip')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (r.height < 43.5 || r.width < 43.5);
    }).map(el => `${el.tagName}.${el.className}:${el.textContent.trim().slice(0, 20)}:${Math.round(el.getBoundingClientRect().height)}`);
    const broken = [...root.querySelectorAll('.hh,.t.num,.clock,.slot .num')].filter(el => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight || 30) * 1.6 && el.getClientRects().length > 1)
      .map(el => el.textContent);
    const clipped = [...root.querySelectorAll('.row,.next,.card,.kpi')].filter(el => el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== 'auto').length;
    const box = sel => root.querySelector(sel)?.getBoundingClientRect();
    const [lg, stt, tl] = [box('.logo svg'), box('.status'), box('.tools')];
    const hit = (a, b) => a && b && a.width && b.width && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const statusWidth = [...root.querySelectorAll('.status > *')].reduce((s, el) => s + el.getBoundingClientRect().width, 0);
    const overlap = hit(lg, stt) || hit(stt, tl) || statusWidth > stt.width + 12;
    return {overflow, small, broken, clipped, overlap};
  });
}
async function axe(page) {
  await page.evaluate(axeSource);
  return page.evaluate(async () => (await window.axe.run(document.getElementById('cdf-root'), {runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa']}}))
    .violations.map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`));
}
const shot = (page, name) => page.screenshot({path: path.join(out, `${name}.png`)});

server.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});

  await check('responsable : 186 couverts, files, prochaine action, compteurs calculés', async () => {
    const page = await open();
    const data = await page.evaluate(() => ({
      next: document.querySelector('.next .who2')?.textContent,
      kpis: [...document.querySelectorAll('.kpi b')].map(b => b.textContent),
      lanes: [...document.querySelectorAll('.lane[data-k]')].map(l => l.dataset.k),
      rows: document.querySelectorAll('#cdf-feed .row').length,
      charge: document.querySelector('.kpi.load') !== null
    }));
    assert.match(data.next, /Lambert/);
    assert.deepEqual(data.lanes, ['now', 'soon', 'later', 'seated']);
    assert.equal(data.rows, 50);
    assert.equal(data.kpis.at(-1), '186');
    assert.equal(data.charge, false, 'aucun seuil sans donnée serveur');
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  const formats = [[320, 640], [640, 320], [390, 844], [844, 390], [834, 1112], [1112, 834], [1024, 768], [1440, 900]];
  for (const theme of ['light', 'dark']) for (const [width, height] of formats) {
    await check(`mise en page ${width}×${height} ${theme}`, async () => {
      const page = await open(`theme=${theme}`, {width, height});
      const a = await layoutAudit(page);
      assert.equal(a.overflow, 0, 'pas de défilement horizontal');
      assert.deepEqual(a.small, [], 'cibles ≥ 44 px');
      assert.deepEqual(a.broken, [], 'heures sur une ligne');
      assert.equal(a.clipped, 0, 'aucun contenu rogné');
      assert.equal(a.overlap, false, 'logo, heure, synchronisation et outils sans chevauchement');
      if ([320, 390, 834, 1440].includes(width) || width === 844) await shot(page, `poste-${width}x${height}-${theme}`);
      await page.close();
    });
  }

  await check('zoom 200 % (1440 → 720 px CSS) : lisible, sans débordement', async () => {
    const page = await open('', {width: 720, height: 450});
    const a = await layoutAudit(page);
    assert.equal(a.overflow, 0); assert.deepEqual(a.small, []); assert.deepEqual(a.broken, []);
    await shot(page, 'poste-zoom200');
    await page.close();
  });

  await check('accessibilité axe (clair et sombre, 1440 et 390)', async () => {
    for (const [q, vp] of [['', {width: 1440, height: 900}], ['theme=dark', {width: 1440, height: 900}], ['theme=dark', {width: 390, height: 844}], ['role=employee', {width: 390, height: 844}]]) {
      const page = await open(q, vp);
      assert.deepEqual(await axe(page), [], `${q} ${vp.width}`);
      await page.close();
    }
  });

  await check('clavier : lien d’évitement en premier, synchronisation textuelle sur mobile', async () => {
    const page = await open('', {width: 390, height: 844});
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
    const sync = await page.evaluate(() => document.querySelector('[data-cdf="sync"]').innerText.trim());
    assert.match(sync, /À jour\s+20:03/);
    await page.close();
    const stale = await open('state=stale', {width: 320, height: 640});
    assert.match(await stale.evaluate(() => document.querySelector('[data-cdf="sync"]').innerText.trim()), /Hors ligne\s+20:03/);
    await stale.close();
  });

  await check('départ anticipé : ticket à l’ouverture, focus non dangereux, Échap rend le focus, aucun appel', async () => {
    const page = await open();
    const btn = page.locator('#cdf-feed .row[data-id] button[data-cdf-depart]').filter({hasText: 'Constater'}).last();
    const id = await btn.getAttribute('data-cdf-depart');
    await btn.focus(); await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.cdf-sheet[open]');
    const info = await page.evaluate(() => ({focus: document.activeElement.textContent.trim(), text: document.querySelector('dialog.cdf-sheet').innerText}));
    assert.equal(info.focus, 'Encore à table');
    assert.match(info.text, /non atteinte/);
    await shot(page, 'depart-anticipe-1440');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog.cdf-sheet').open);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.cdfDepart), id, 'focus rendu au bouton initiateur');
    assert.equal(await page.evaluate(() => window.__benchCalls.length), 0);
    await page.close();
  });

  await check('départ confirmé : attente sans faux succès, double clic = un appel, annulation sur reçu (responsable)', async () => {
    const page = await open('delay=600');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    const confirm = page.locator('[data-cdf="sheet-confirm"]');
    await confirm.click(); await confirm.click({force: true}).catch(() => {});
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.toast').count(), 0, 'aucun succès avant la réponse');
    await page.waitForSelector('.toast');
    const toast = await page.locator('.toast').first().innerText();
    assert.match(toast, /libérée/); assert.match(toast, /Annuler/);
    assert.equal(await page.evaluate(() => window.__benchCalls.filter(c => c.kind === 'quick').length), 1);
    await shot(page, 'depart-recu-annulation-1440');
    await page.locator('.toast [data-cdf-undo]').click();
    await page.waitForFunction(() => window.__benchCalls.some(c => c.kind === 'undo'));
    await page.waitForSelector('.toast >> text=Libération annulée.');
    await page.close();
  });

  await check('chemin canonique (sans quick_release) : libération sans bouton Annuler', async () => {
    const page = await open('role=manager-canonical');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    assert.match(await page.locator('dialog.cdf-sheet').innerText(), /Aucune annulation rapide/);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForSelector('.toast');
    assert.equal(await page.locator('.toast [data-cdf-undo]').count(), 0);
    assert.equal(await page.evaluate(() => window.__benchCalls[0].kind), 'status');
    await page.close();
  });

  await check('réponse reçue mais contexte non frais : « Résultat à vérifier », sans reçu ni nouvel essai', async () => {
    const page = await open('mode=verify');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForSelector('.toast[data-tone="verify"][role="alert"]');
    const t = await page.locator('.toast').innerText();
    assert.match(t, /Résultat à vérifier/); assert.doesNotMatch(t, /Annuler/);
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.__benchCalls.length), 1);
    await shot(page, 'resultat-a-verifier-1440');
    await page.close();
  });

  await check('confirmation devenue obsolète (autre poste) : bouton désactivé, aucune action', async () => {
    const page = await open();
    const id = await page.locator('#cdf-feed button[data-cdf-depart]').first().getAttribute('data-cdf-depart');
    await page.locator('#cdf-feed button[data-cdf-depart]').first().click();
    await page.evaluate(id => { const b = window.__bench; b.snap = {...b.snap, revision: 'autre-poste', reservations: b.snap.reservations.map(r => r.id === id ? {...r, editVersion: 'v-autre'} : r)}; }, id);
    assert.equal(await page.locator('[data-cdf="sheet-confirm"]').isDisabled(), true);
    assert.match(await page.locator('[data-cdf="sheet-obsolete"]').innerText(), /mis à jour/);
    await page.close();
  });

  await check('lecture seule (données périmées) : toutes les actions désactivées, tables libres comprises', async () => {
    const page = await open('state=stale');
    const enabled = await page.evaluate(() => [...document.querySelectorAll('#cdf-root [data-action], #cdf-root [data-cdf-depart]')].filter(b => !b.disabled).map(b => b.dataset.action || 'depart'));
    assert.deepEqual(enabled, []);
    assert.ok(await page.locator('.tchip[disabled]').count() > 0);
    assert.match(await page.locator('.banner.err').innerText(), /Synchronisation interrompue/);
    await shot(page, 'lecture-seule-1440');
    await page.close();
  });

  await check('chargement, service vide, recherche sans résultat', async () => {
    const loading = await open('state=loading');
    assert.equal(await loading.locator('[aria-busy="true"]').count() > 0, true);
    await shot(loading, 'chargement-1440'); await loading.close();
    const empty = await open('state=empty', {width: 390, height: 844});
    assert.match(await empty.locator('#cdf-feed').innerText(), /Aucun client sur ce service/);
    await shot(empty, 'vide-390'); await empty.close();
    const none = await open('q=zzz');
    assert.match(await none.locator('#cdf-feed').innerText(), /Aucun client ne correspond/);
    assert.equal(await none.locator('.next [data-action]').count(), 0, 'aucune action hors recherche');
    assert.match(await none.locator('.scope-note').innerText(), /Vue du service hors recherche/);
    assert.equal(await none.locator('[data-cdf="side"] .vrow').count(), 0);
    await shot(none, 'recherche-vide-1440'); await none.close();
  });

  await check('salarié : allergies non autorisées absentes, départ = fiche existante (sans raccord B), pas de passage', async () => {
    const page = await open('role=employee');
    const text = await page.evaluate(() => document.getElementById('cdf-root').innerText);
    assert.doesNotMatch(text, /Arachides|Gluten|Lactose/);
    const dep = await page.evaluate(() => [...document.querySelectorAll('#cdf-feed .row[data-c="seated"] .act button, #cdf-feed .row[data-c="verify"] .act button')].map(b => b.dataset.action));
    assert.ok(dep.length > 0 && dep.every(a => a === 'employee-record'));
    assert.equal(await page.locator('[data-cdf-depart]').count(), 0, 'aucune libération sur place simulée');
    assert.equal(await page.locator('[data-action="passage"]').count(), 0);
    assert.equal(await page.locator('.kpi.load').count(), 0);
    await shot(page, 'salarie-1440');
    await page.close();
    const norank = await open('role=employee-norank', {width: 390, height: 844});
    assert.match(await norank.locator('.banner.info').innerText(), /Aucun rang ni renfort/);
    assert.equal(await norank.evaluate(() => [...document.querySelectorAll('[data-action],[data-cdf-depart]')].filter(b => !b.disabled).length), 0);
    await shot(norank, 'salarie-sans-rang-390'); await norank.close();
  });

  await check('tiroir Tables (mobile) : piège de focus, départ depuis le tiroir, Échap en cascade', async () => {
    const page = await open('', {width: 390, height: 844});
    await page.locator('[data-key="th:tables"]').click();
    await page.waitForSelector('dialog.cdf-drawer[open]');
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.querySelector('dialog.cdf-drawer').contains(document.activeElement)), true, 'focus piégé');
    await shot(page, 'tiroir-390');
    const dep = page.locator('dialog.cdf-drawer button[data-cdf-depart]').first();
    const key = await dep.getAttribute('data-key');
    await dep.click();
    await page.waitForSelector('dialog.cdf-sheet[open]');
    await shot(page, 'depart-390');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), key, 'retour au bouton du tiroir');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog.cdf-drawer').open);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'th:tables', 'retour au bouton initiateur');
    await page.close();
  });

  await check('« Maintenant » amène la file urgente ; actions existantes transmises à Express', async () => {
    const page = await open('', {width: 390, height: 844});
    await page.locator('[data-key="th:now"]').click();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.cdfLane), 'now');
    const {top, bar} = await page.evaluate(() => ({top: document.querySelector('#cdf-lane-now').getBoundingClientRect().top,
      bar: document.querySelector('[data-cdf="appbar"]').getBoundingClientRect().bottom}));
    assert.ok(top >= bar - 1 && top < bar + 120, `file urgente visible sous la barre (${top} / ${bar})`);
    await page.locator('#cdf-feed .row[data-c="arrived"] [data-action="select"]').first().click();
    assert.match(await page.evaluate(() => window.__benchLog.at(-1)), /select · res-lambert/);
    await page.close();
  });

  await check('vue compacte ≥ 900 px uniquement', async () => {
    const page = await open();
    await page.locator('[data-cdf-view="compact"]').click();
    assert.equal(await page.locator('table.ctable').count(), 1);
    await shot(page, 'compact-1440');
    await page.setViewportSize({width: 834, height: 1112});
    await page.evaluate(() => window.__bench.view.update());
    assert.equal(await page.locator('table.ctable').count(), 0, 'pas de vue compacte sous 900 px');
    await page.close();
  });

  await check('seuil serveur affiché seulement s’il est fourni', async () => {
    const page = await open('charge=1&theme=dark');
    assert.match(await page.locator('.kpi.load').innerText(), /54 \/ 61/);
    await shot(page, 'seuil-serveur-1440-dark');
    await page.close();
  });

  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
