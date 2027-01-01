'use strict';
// LF-CDF-01 A2R1 — corrections de relecture (Emma/Oscar/Victor), banc local à données fictives.
// (1) courses async confirmation/annulation : invalidate, changement de compte, destroy,
//     réouverture, résultat incertain, fermeture bloquée pendant l'envoi, purge complète,
//     garde locale au clic des data-action (droits/en ligne/fraîcheur/accompagnement relus).
// (2) allergies salarié : defaultScope ET canViewAllergies===true (y compris ancien format).
// (3) état hors ligne cohérent, « Table encore occupée » sans masquer la salle, CTA vers la
//     fiche existante sur table occupée, affordance 320, CTA en paysage court, saut compact.
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = process.env.BROWSER_ARTIFACTS || path.join(root, 'test-results/cdf-poste-commande-r1');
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
  catch (error) { failures++; results.push(`not ok - ${name}\n  ${String(error.stack || error).split('\n').slice(0, 8).join('\n  ')}`); }
}
async function open(query = '', viewport = {width: 1440, height: 900}) {
  const context = await browser.newContext({viewport});
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(`${base}/tests/fixtures/cdf-view-bench.html?${query}`);
  await page.waitForFunction(() => window.__benchReady === true);
  page.done = () => context.close();
  return page;
}
const shot = (page, name) => page.screenshot({path: path.join(out, `${name}.png`)});
const sheetOpen = page => page.evaluate(() => document.querySelector('dialog.cdf-sheet')?.open === true);
const toastTexts = page => page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.innerText.trim()));
const calls = page => page.evaluate(() => window.__benchCalls.length);
async function startConfirm(page, nth = 0) {
  const btn = page.locator('#cdf-feed button[data-cdf-depart]').nth(nth);
  const id = await btn.getAttribute('data-cdf-depart');
  await btn.click();
  await page.waitForSelector('dialog.cdf-sheet[open]');
  return id;
}
const release = page => page.evaluate(() => window.__benchRelease());
const settle = page => page.waitForTimeout(250);

server.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});

  // ---------- (1) Courses asynchrones ----------
  await check('confirmation en vol puis invalidate puis réouverture B : B intact, aucun message sur A', async () => {
    const page = await open('hold=1');
    const a = await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await page.evaluate(() => window.__bench.view.invalidate());
    assert.equal(await sheetOpen(page), false, 'invalidate ferme la confirmation même en cours d’envoi');
    const b = await startConfirm(page, 1);
    assert.notEqual(a, b);
    const titleB = await page.locator('#cdf-sh-title').innerText();
    await release(page); await settle(page);
    assert.equal(await sheetOpen(page), true, 'la nouvelle confirmation B n’est pas fermée par la réponse de A');
    assert.equal(await page.locator('#cdf-sh-title').innerText(), titleB);
    assert.deepEqual(await toastTexts(page), [], 'aucun message ni reçu pour A après invalidate');
    assert.equal(await page.evaluate(() => window.__benchResults[0]?.code), 'verify', 'la réponse de A est bien incertaine côté contrôleur');
    assert.deepEqual(page.errors, []);
    await page.done();
  });

  await check('confirmation en vol puis changement de compte A→B : purge, aucun message ni rafraîchissement pour A', async () => {
    const page = await open('hold=1');
    await page.locator('[data-cdf="q"]').fill('Mar');
    await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await page.evaluate(() => { window.__bench.switchAccount(); window.__bench.view.update(); });
    assert.equal(await sheetOpen(page), false);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#cdf-root input[type="search"]')].map(i => i.value)), ['', '']);
    await release(page); await settle(page);
    assert.deepEqual(await toastTexts(page), []);
    assert.equal(await sheetOpen(page), false);
    await page.done();
  });

  await check('pendant l’envoi : « Encore à table », croix, Échap et fond ne ferment pas', async () => {
    const page = await open('hold=1');
    await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    assert.equal(await page.locator('[data-cdf="sheet-keep"]').isDisabled(), true, '« Encore à table » désactivé pendant l’envoi');
    await page.evaluate(() => document.querySelector('[data-cdf="sheet-keep"]').dispatchEvent(new MouseEvent('click', {bubbles: true})));
    await page.evaluate(() => document.querySelector('[data-cdf="sheet-close"]').dispatchEvent(new MouseEvent('click', {bubbles: true})));
    await page.keyboard.press('Escape');
    await page.mouse.click(4, 4);
    assert.equal(await sheetOpen(page), true, 'la confirmation reste ouverte pendant l’envoi');
    await shot(page, 'envoi-en-cours-1440');
    await release(page);
    await page.waitForSelector('.toast');
    assert.match((await toastTexts(page))[0], /libérée/);
    assert.equal(await sheetOpen(page), false);
    await page.done();
  });

  await check('destroy pendant l’envoi : contrôleur invalidé (reçu antérieur inutilisable), aucune erreur ni message', async () => {
    const page = await open('hold=1');
    await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await release(page);
    await page.waitForSelector('.toast [data-cdf-undo]');
    assert.equal(await page.evaluate(() => window.__bench.controller.undoAvailable(window.__benchResults[0].receipt)), true);
    await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 2);
    await page.evaluate(() => window.__bench.view.destroy());
    assert.equal(await page.evaluate(() => window.__bench.controller.undoAvailable(window.__benchResults[0].receipt)), false, 'destroy invalide le contrôleur');
    await release(page); await settle(page);
    assert.equal(await page.evaluate(() => document.getElementById('cdf-root').innerHTML), '');
    assert.deepEqual(page.errors, []);
    await page.done();
  });

  await check('annulation en vol puis invalidate : aucun « Libération annulée » ni résultat affiché après coup', async () => {
    const page = await open('hold=1');
    await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 1);
    await release(page);
    await page.locator('.toast [data-cdf-undo]').click();
    await page.waitForFunction(() => window.__benchCalls.length === 2);
    await page.evaluate(() => window.__bench.view.invalidate());
    assert.deepEqual(await toastTexts(page), []);
    await release(page); await settle(page);
    assert.deepEqual(await toastTexts(page), [], 'aucun message pour l’ancienne annulation');
    assert.deepEqual(page.errors, []);
    await page.done();
  });

  await check('invalidate purge recherche (deux champs), messages, tiroir, confirmation et identité', async () => {
    const page = await open('', {width: 390, height: 844});
    await startConfirm(page, 0);
    await page.locator('[data-cdf="sheet-confirm"]').click();
    await page.waitForSelector('.toast');
    await page.locator('[data-cdf="q2"]').fill('T8');
    assert.equal(await page.locator('[data-cdf="q"]').inputValue(), 'T8', 'les deux champs sont synchronisés');
    await page.locator('[data-key="th:tables"]').click();
    await page.locator('dialog.cdf-drawer button[data-cdf-depart]').first().click();
    await page.waitForSelector('dialog.cdf-sheet[open]');
    await page.evaluate(() => window.__bench.view.invalidate());
    const s = await page.evaluate(() => ({
      inputs: [...document.querySelectorAll('#cdf-root input[type="search"]')].map(i => i.value),
      toasts: document.querySelectorAll('.toast').length,
      drawer: document.querySelector('dialog.cdf-drawer').open, sheet: document.querySelector('dialog.cdf-sheet').open,
      who: document.querySelector('#cdf-root .who')?.innerText ?? null,
      searching: /Vue du service hors recherche/.test(document.getElementById('cdf-root').innerText)
    }));
    assert.deepEqual(s, {inputs: ['', ''], toasts: 0, drawer: false, sheet: false, who: null, searching: false});
    await page.done();
  });

  await check('garde locale au clic : instantané périmé, autre poste ou droits révoqués = action non transmise', async () => {
    const page = await open();
    await page.evaluate(() => { const b = window.__bench; b.silent({...b.snap, fresh: false}); });
    await page.locator('#cdf-feed [data-action="select"]').first().click();
    assert.equal(await page.evaluate(() => window.__benchLog.length), 0, 'périmé : rien transmis à Express');
    assert.equal(await page.locator('#cdf-feed [data-action="select"]').first().isDisabled(), true, 'écran remis à jour');
    await page.evaluate(() => { const b = window.__bench; b.snap = {...b.snap, fresh: true}; });
    await page.evaluate(() => { const b = window.__bench; b.silent({...b.snap, reservations: b.snap.reservations.map(r => r.id === 'res-lambert' ? {...r, claimed: true} : r)}); });
    await page.locator('#cdf-feed [data-action="select"][data-value="res-lambert"]').click();
    assert.equal(await page.evaluate(() => window.__benchLog.length), 0, 'accompagné par un autre poste : rien transmis');
    await page.done();
    const emp = await open('role=employee');
    await emp.evaluate(() => window.__bench.setRights({accompany: false, install: false}));
    await emp.locator('#cdf-feed [data-action="employee-record"]').first().click();
    assert.equal(await emp.evaluate(() => window.__benchLog.length), 0, 'droits révoqués : rien transmis');
    await emp.done();
  });

  // ---------- (2) Allergies ----------
  await check('allergies salarié : visibles seulement avec defaultScope et canViewAllergies, retirées à la révocation', async () => {
    const allergyState = page => page.evaluate(() => ({
      text: /Arachides|Gluten|Lactose|Fruits à coque/.test(document.getElementById('cdf-root').innerText),
      icons: document.querySelectorAll('#cdf-root [data-mention="allergy"]').length}));
    const granted = await open('role=employee&allergies=1');
    const g = await allergyState(granted);
    assert.equal(g.text, true, 'données réellement présentes et autorisées (test non vacu)');
    assert.ok(g.icons > 0);
    await granted.evaluate(() => { window.__bench.setRights({allergies: false}); window.__bench.view.update(); });
    assert.deepEqual(await allergyState(granted), {text: false, icons: 0}, 'révocation : ni texte ni icône');
    await granted.done();
    for (const q of ['role=employee', 'role=employee&legacy=1', 'role=employee-norank&allergies=1']) {
      const page = await open(q);
      assert.deepEqual(await allergyState(page), {text: false, icons: 0}, q);
      await page.done();
    }
    const manager = await open();
    assert.equal((await allergyState(manager)).text, true, 'responsable : droit réel conservé');
    await manager.done();
  });

  // ---------- (3) Emma ----------
  await check('hors ligne avec instantané frais : barre, bandeau, en-tête et actions cohérents', async () => {
    const page = await open();
    const headerGap = () => page.evaluate(() => {
      const seg = document.querySelector('.appbar .seg').getBoundingClientRect(), st = document.querySelector('.appbar .status');
      const kids = [...st.children].map(k => k.getBoundingClientRect()).filter(r => r.width);
      const sameRow = kids.filter(r => r.top < seg.bottom && seg.top < r.bottom);
      return {minGap: sameRow.length ? Math.min(...sameRow.map(r => r.left - seg.right)) : 99, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth};
    });
    const widths = [1440, 1366, 1280, 1024, 834, 390, 320];
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      const g = await headerGap();
      assert.ok(g.minGap >= 8 && g.overflow === 0, `${width} px en ligne : barre sans chevauchement (${g.minGap})`);
    }
    await page.setViewportSize({width: 1440, height: 900});
    await page.context().setOffline(true);
    await page.waitForTimeout(150);
    const s = await page.evaluate(() => ({
      sync: document.querySelector('[data-cdf="sync"]').innerText, live: document.querySelector('.cmd .live')?.innerText ?? '',
      banner: Boolean(document.querySelector('.banner.err')),
      enabled: [...document.querySelectorAll('#cdf-root [data-action], #cdf-root [data-cdf-depart]')].filter(b => !b.disabled).length}));
    assert.match(s.sync, /Hors ligne/);
    assert.doesNotMatch(s.live, /en direct/, 'l’en-tête ne dit pas « en direct » hors ligne');
    assert.equal(s.banner, true); assert.equal(s.enabled, 0);
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      const g = await headerGap();
      assert.ok(g.minGap >= 8 && g.overflow === 0, `${width} px hors ligne : barre sans chevauchement (${g.minGap})`);
    }
    await page.setViewportSize({width: 1440, height: 900});
    await shot(page, 'hors-ligne-frais-1440');
    await page.context().setOffline(false);
    await page.waitForTimeout(150);
    assert.match(await page.locator('.cmd .live').innerText(), /en direct/);
    await page.done();
  });

  await check('table encore occupée : salle conservée, avertissement aussi sur les arrivées suivantes et en compact', async () => {
    const page = await open();
    const nak = page.locator('#cdf-feed .row[data-id="res-nakamura"] .tbl');
    assert.match(await nak.innerText(), /Salle principale/);
    assert.match(await nak.innerText(), /Table encore occupée/);
    const audit = () => page.evaluate(sel => {
      const occ = new Set(window.__bench.snap.reservations.filter(r => r.status === 'seated').flatMap(r => r.tables));
      const rows = [...document.querySelectorAll(sel)].filter(r => r.dataset.c && !['seated', 'verify'].includes(r.dataset.c));
      const onOcc = rows.filter(r => (r.querySelector('.tn,td:nth-child(6) b')?.textContent.match(/\d+/g) ?? []).some(n => occ.has(Number(n))));
      return {onOcc: onOcc.length, later: onOcc.filter(r => r.dataset.c === 'upcoming').length, warned: onOcc.filter(r => /Table encore occupée/.test(r.innerText)).length};
    }, '#cdf-feed .row, #cdf-feed tr[data-c]');
    const feed = await audit();
    assert.ok(feed.later > 0, 'cas réel sur les arrivées suivantes');
    assert.equal(feed.warned, feed.onOcc);
    await page.locator('[data-cdf-view="compact"]').click();
    const compact = await audit();
    assert.ok(compact.onOcc > 0); assert.equal(compact.warned, compact.onOcc);
    await page.done();
  });

  await check('CTA : table libre = « Installer · T3 » ; table occupée (T14) = fiche et alternatives existantes, jamais Installer', async () => {
    const page = await open();
    const lambert = page.locator('#cdf-feed .row[data-id="res-lambert"] .act button');
    assert.match(await lambert.innerText(), /Installer · T3/);
    assert.match(await lambert.getAttribute('class'), /btn-p/);
    const nak = page.locator('#cdf-feed .row[data-id="res-nakamura"] .act button');
    const text = await nak.innerText();
    assert.doesNotMatch(text, /Installer/);
    assert.match(text, /Fiche et alternatives/);
    assert.equal(await nak.getAttribute('data-action'), 'select', 'fiche existante (installation/échange/fusion selon le moteur)');
    assert.doesNotMatch(await nak.getAttribute('class'), /btn-p/);
    await page.locator('[data-cdf-view="compact"]').click();
    assert.doesNotMatch(await page.locator('table.ctable tr:has-text("Nakamura") .act').innerText(), /Installer/);
    await page.setViewportSize({width: 1440, height: 900});
    await page.locator('[data-cdf-view="feed"]').click();
    await page.locator('#cdf-feed .row[data-id="res-nakamura"]').scrollIntoViewIfNeeded();
    await shot(page, 'table-occupee-alternatives-1440');
    await page.done();
  });

  await check('320 px : indicateurs et salles défilent horizontalement avec chiffres visibles et affordance discrète', async () => {
    const page = await open('', {width: 320, height: 640});
    const s = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      // Boîte des chiffres eux-mêmes (le <b> occupe toute la largeur de la carte).
      const glyphs = b => { const r = document.createRange(); r.selectNodeContents(b); return r.getBoundingClientRect(); };
      const nums = [...document.querySelectorAll('.kpis .kpi b')].filter(b => { const r = glyphs(b); return r.left >= 0 && r.right <= vw - 34 && r.width > 0; }).length;
      const hint = sel => { const h = document.querySelector(`${sel} .more`); return Boolean(h && h.getClientRects().length && getComputedStyle(h).visibility !== 'hidden' && getComputedStyle(h).opacity !== '0'); };
      return {nums, kpiHint: hint('[data-scroll="kpis"]'), tabHint: hint('[data-scroll="tabs"]'),
        tabCounts: [...document.querySelectorAll('.tab .c')].map(c => c.textContent.match(/\d+/)?.[0]).filter(Boolean).length};
    });
    assert.ok(s.nums >= 3, `au moins 3 chiffres d’indicateurs visibles (${s.nums})`);
    assert.equal(s.kpiHint, true, 'affordance indicateurs'); assert.equal(s.tabHint, true, 'affordance salles');
    assert.ok(s.tabCounts >= 2);
    await shot(page, 'mobile-320-affordance');
    await page.evaluate(() => { const k = document.querySelector('.kpis'); k.scrollLeft = k.scrollWidth; k.dispatchEvent(new Event('scroll')); });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.querySelector('[data-scroll="kpis"]').dataset.more), 'false', 'affordance retirée en fin de défilement');
    await shot(page, 'mobile-320-affordance-fin');
    await page.done();
  });

  await check('paysage court 844×390 : CTA principal et dernière action atteignables au défilement, non masqués', async () => {
    const page = await open('', {width: 844, height: 390});
    const reachable = sel => page.evaluate(sel => {
      const el = [...document.querySelectorAll(sel)].at(-1); el.scrollIntoView({block: 'center'});
      const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && el.contains(hit));
    }, sel);
    assert.equal(await reachable('.next .acts button'), true, 'CTA de la prochaine action');
    assert.equal(await reachable('#cdf-feed .act button'), true, 'dernière action du fil au-dessus de la barre du pouce');
    await page.evaluate(() => document.querySelector('.next .acts button').scrollIntoView({block: 'center'}));
    await shot(page, 'paysage-court-cta');
    await page.done();
  });

  await check('vue compacte : un indicateur amène à une cible réelle (groupe) avec focus, ou au fil en repli', async () => {
    const page = await open();
    await page.locator('[data-cdf-view="compact"]').click();
    for (const k of ['soon', 'seated', 'now']) {
      await page.locator(`.kpis [data-cdf-jump="${k}"]`).first().click();
      const s = await page.evaluate(() => {
        const a = document.activeElement, r = a.getBoundingClientRect();
        return {id: a.id || a.dataset.cdfLane || '', visible: r.top >= 0 && r.top < innerHeight, kpi: a.classList.contains('kpi')};
      });
      assert.equal(s.kpi, false, `${k} : le focus quitte l’indicateur`);
      assert.match(s.id, new RegExp(k));
      assert.equal(s.visible, true);
    }
    await page.done();
  });

  await browser.close(); server.close();
  console.log(results.join('\n'));
  console.log(`# pass ${results.length - failures}\n# fail ${failures}`);
  process.exitCode = failures ? 1 : 0;
});
