'use strict';
// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — barre plein écran, attendus, Passage, informations client.
// Fixture locale, données fictives, aucun réseau externe. Téléphone portrait/paysage, tablette
// portrait/paysage, PC ; clair/sombre ; service chargé (48 lignes) ; tactile ; axe-core.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..');
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'test-results/rm-livefloor-final');
const TYPES = {'.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript'};
const ALLOWED = new Set(['/tests/browser/fixtures/rm-livefloor-final.html', '/ui/tokens.css', '/ui/live-floor/lf-final.css', '/ui/live-floor/lf-icons.mjs',
  '/service-v3-express-data.mjs', '/service-rooms/placement-scope.mjs',
  '/ui/live-floor/lf-toolbar.mjs', '/ui/live-floor/lf-expected-panel.mjs', '/ui/live-floor/lf-passage.mjs', '/ui/live-floor/lf-guest-mentions.mjs',
  '/ui/live-floor/lf-guest-mentions-ui.mjs', '/tests/fixtures/rm-livefloor-final.fixtures.mjs', '/node_modules/axe-core/axe.min.js']);
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (!ALLOWED.has(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, {'content-type': TYPES[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store'});
  res.end(fs.readFileSync(path.join(root, p)));
});
const VIEWPORTS = [[390, 844, 'phone-portrait'], [844, 390, 'phone-landscape'], [768, 1024, 'tablet-portrait'], [1024, 768, 'tablet-landscape'], [1280, 800, 'desktop'], [1440, 900, 'desktop']];

(async () => {
  let browser; const results = [];
  try {
    fs.mkdirSync(out, {recursive: true});
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
    for (const [width, height, layout] of VIEWPORTS) for (const theme of ['light', 'dark']) {
      const touch = width < 1280;
      const ctx = await browser.newContext({viewport: {width, height}, hasTouch: touch, isMobile: width < 900 && touch, colorScheme: theme, deviceScaleFactor: 1});
      await ctx.route(u => !u.href.startsWith(origin), r => r.abort());
      const page = await ctx.newPage(); const errors = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      const tap = sel => touch ? page.locator(sel).first().tap() : page.locator(sel).first().click();
      const tag = `${width}x${height} ${theme}`;
      await page.goto(`${origin}/tests/browser/fixtures/rm-livefloor-final.html?theme=${theme}`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});

      // 1. Barre : disposition, recherche centrée, pas de défilement horizontal, cibles tactiles.
      assert.equal(await page.getAttribute('.lfx-bar', 'data-layout'), layout, tag);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, `${tag} défilement horizontal ${overflow}px`);
      const bar = await page.evaluate(() => {
        const b = document.querySelector('.lfx-bar').getBoundingClientRect(), c = document.querySelector('.lfx-bar-center').getBoundingClientRect();
        const items = [...document.querySelectorAll('.lfx-bar button, .lfx-bar select, .lfx-bar input')].filter(n => n.getClientRects().length).map(n => n.getBoundingClientRect());
        const box = sel => { const n = document.querySelector(sel); const rs = [...n.querySelectorAll('button,select,input,label,output')].filter(x => x.getClientRects().length && x.getBoundingClientRect().width > 2).map(x => x.getBoundingClientRect());
          return rs.length ? {l: Math.min(...rs.map(r => r.left)), r: Math.max(...rs.map(r => r.right))} : null; };
        const [st, ce, en] = ['.lfx-bar-start', '.lfx-bar-center', '.lfx-bar-end'].map(box);
        const sameRow = document.querySelector('.lfx-bar').dataset.layout !== 'phone-portrait';
        return {h: b.height, center: c.left + c.width / 2, right: Math.max(...items.map(r => r.right)), bottom: Math.max(...items.map(r => r.bottom)),
          overlap: sameRow ? (st.r > ce.l + 0.5) || (ce.r > en.l + 0.5) : st.r > ce.l + 0.5, searchW: ce.r - ce.l};
      });
      assert.equal(bar.overlap, false, `${tag} zones de la barre qui se chevauchent`);
      assert.ok(bar.right <= width + 0.5, `${tag} commande hors écran ${bar.right}`);
      if (layout === 'tablet-landscape' || layout === 'desktop') {
        assert.ok(Math.abs(bar.center - width / 2) <= 2, `${tag} recherche non centrée (${bar.center} / ${width / 2})`);
        assert.ok(bar.h <= 64, `${tag} barre trop haute ${bar.h}`);
        assert.ok(bar.searchW >= 260, `${tag} recherche trop étroite ${bar.searchW}`);
      }
      if (layout === 'phone-landscape') assert.ok(bar.h <= 60, `${tag} barre paysage ${bar.h}`);
      if (layout === 'phone-portrait') assert.ok(bar.h <= 120, `${tag} barre portrait ${bar.h}`);
      const planH = await page.evaluate(() => document.querySelector('.fx-plan').getBoundingClientRect().height);
      assert.ok(planH >= (layout === 'phone-landscape' ? 300 : 320), `${tag} plan prioritaire ${planH}`);
      if (touch) {
        const small = await page.evaluate(() => [...document.querySelectorAll('.lfx-root button, .lfx-root select, .lfx-occ, .lfx-opt')]
          .filter(b => b.getClientRects().length && !b.closest('.lfx-ibtn--sm')).filter(b => b.getBoundingClientRect().height < 38)
          .map(b => (b.textContent.trim() || b.getAttribute('aria-label')).slice(0, 30)));
        assert.deepEqual(small, [], `${tag} cibles trop petites`);
      }

      // 2. Recherche (dépliée en téléphone paysage) : met en évidence la table.
      if (layout === 'phone-landscape') await tap('[data-lfx-search-open]');
      await page.fill('[data-lfx-search]', 't12');
      assert.equal(await page.getAttribute('[data-table="T12"]', 'data-hit'), 'true', tag);
      await page.fill('[data-lfx-search]', '');

      // 3. Panneau : attendus et clients sans réservation séparés, commande autonome UserPlus.
      assert.ok(await page.locator('[data-list="expected"] .lfx-arr').count() >= 15, tag);
      assert.equal(await page.locator('[data-list="walk"] .lfx-arr').count(), 7, tag);
      assert.equal(await page.locator('.lfx-panel [data-lfx-welcome] [data-lucide-name="user-plus"]').count(), 1);
      assert.equal(await page.locator('.lfx-arr [data-lfx-welcome]').count(), 0, 'commande jamais logée sous une fiche');
      const firstTags = await page.locator('[data-list="expected"] [data-row="r1"] .lfx-badge').evaluateAll(n => n.map(x => x.dataset.mention));
      assert.equal(firstTags[0], 'allergy', `${tag} allergie en premier ${firstTags}`);
      // Pastilles du plan : ne recouvrent pas le numéro de table.
      const overlap = await page.evaluate(() => { const t = document.querySelector('[data-table="T3"]'); const n = t.querySelector('span').getBoundingClientRect(), m = t.querySelector('.lfx-marks')?.getBoundingClientRect();
        return m ? !(m.right <= n.left || m.left >= n.right || m.bottom <= n.top || m.top >= n.bottom) : null; });
      assert.equal(overlap, false, `${tag} pastilles sur le numéro`);

      // 4. Zoom, salle, plein écran puis Passage : contexte conservé après validation.
      await tap('[data-lfx-zoom="1"]'); await tap('[data-lfx-zoom="1"]');
      await page.selectOption('[data-lfx-room]', 'salon');
      const before = await page.evaluate(() => ({...window.__lfx.ui}));
      assert.equal(before.zoom, 1.5); assert.equal(before.room, 'salon'); assert.equal(before.fullscreen, true);
      await page.screenshot({path: path.join(out, `plan-${width}x${height}-${theme}.png`)});
      const axeRun = async () => page.evaluate(async () => (await axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa']})).violations
        .filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id + ':' + v.nodes.map(n => n.target.join(' ')).slice(0, 3).join('|')));
      await page.addScriptTag({url: '/node_modules/axe-core/axe.min.js'});
      assert.deepEqual(await axeRun(), [], `${tag} axe plan`);

      await tap('.lfx-panel [data-lfx-welcome]');
      await page.waitForSelector('.lfx-sheet[data-step="guests"]');
      await tap('[data-lfx-guests="2"]');
      await page.waitForSelector('.lfx-sheet[data-step="choose"]');
      const opts = await page.locator('.lfx-opt').count();
      assert.ok(opts > 0, `${tag} options`);
      await page.fill('[data-lfx-pass-name]', 'Passage fictif navigateur');
      await tap('[data-mention-flag="vip"]'); await tap('[data-mention-flag="regular"]');
      assert.equal(await page.getAttribute('[data-mention-flag="vip"]', 'aria-pressed'), 'true');
      assert.equal(await page.getAttribute('[data-mention-flag="regular"]', 'aria-pressed'), 'true', 'VIP et Habitué cumulables');
      await page.locator('.lfx-occ', {hasText: 'Autre occasion'}).first().click();
      assert.equal(await page.locator('.lfx-occ-note').isVisible(), true);
      assert.match(await page.textContent('.lfx-sheet'), /en attente de migration/);
      const sheetOverflow = await page.evaluate(() => { const s = document.querySelector('.lfx-sheet').getBoundingClientRect(); return s.right - innerWidth; });
      assert.ok(sheetOverflow <= 0.5, `${tag} feuille hors écran`);
      assert.deepEqual(await axeRun(), [], `${tag} axe passage`);
      await page.screenshot({path: path.join(out, `passage-${width}x${height}-${theme}.png`)});
      await tap('[data-lfx-pass-confirm]');
      await page.waitForFunction(() => !document.querySelector('.lfx-sheet'));
      const after = await page.evaluate(() => ({ui: {...window.__lfx.ui}, syncs: window.__lfx.syncs()}));
      assert.equal(after.syncs, 1, 'synchronisation existante appelée');
      assert.deepEqual([after.ui.zoom, after.ui.room, after.ui.fullscreen], [1.5, 'salon', true], `${tag} contexte conservé après validation`);
      assert.equal(await page.locator('[data-list="walk"] .lfx-arr').count(), 8, 'le passage rejoint les clients sans réservation');
      assert.equal(await page.locator('[data-table][data-state="seated"]').count() > 0, true);

      // 5. Annulation : aucun ajout, contexte conservé.
      await tap('.lfx-panel [data-lfx-welcome]'); await tap('[data-lfx-guests="4"]'); await tap('[data-lfx-pass-cancel]');
      assert.equal(await page.locator('[data-list="walk"] .lfx-arr').count(), 8);
      assert.deepEqual(await page.evaluate(() => [window.__lfx.ui.zoom, window.__lfx.ui.room]), [1.5, 'salon']);
      assert.deepEqual(errors, [], `${tag} erreurs console`);
      results.push(tag); await ctx.close();
    }

    // 6. Fiche client : modification puis suppression des mentions (persistance de TEST explicite).
    {
      const ctx = await browser.newContext({viewport: {width: 1024, height: 768}, hasTouch: true});
      const page = await ctx.newPage();
      await page.goto(`${origin}/tests/browser/fixtures/rm-livefloor-final.html?persist=fictif`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      await page.locator('[data-open-row="r4"]').tap();
      await page.locator('[data-mention-flag="vip"]').tap();
      await page.locator('.lfx-occ', {hasText: 'Anniversaire de mariage'}).tap();
      await page.locator('[data-save]').tap();
      assert.deepEqual(await page.evaluate(() => window.__lfx.memory.get('1003')), {guest_mentions: {v: 1, vip: true, regular: true, occasion: 'wedding'}});
      await page.locator('[data-open-row="r4"]').tap();
      await page.locator('[data-mention-flag="vip"]').tap(); await page.locator('[data-mention-flag="regular"]').tap();
      await page.locator('.lfx-occ', {hasText: 'Aucune occasion'}).tap();
      await page.locator('[data-save]').tap();
      assert.deepEqual(await page.evaluate(() => window.__lfx.memory.get('1003')), {guest_mentions: null}, 'suppression → NULL');
      // Sans persistance déclarée : Enregistrer reste désactivé.
      await page.goto(`${origin}/tests/browser/fixtures/rm-livefloor-final.html`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      await page.locator('[data-open-row="r4"]').tap();
      assert.equal(await page.locator('[data-save]').isDisabled(), true);
      // Réception (sans droit) : commande désactivée avec raison, listes visibles.
      await page.goto(`${origin}/tests/browser/fixtures/rm-livefloor-final.html?role=reception`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      assert.equal(await page.locator('.lfx-panel [data-lfx-welcome]').isDisabled(), true);
      assert.match(await page.textContent('#lfx-welcome-why'), /consultation/);
      // Serveur·se rang A : Passage limité aux tables du rang.
      await page.goto(`${origin}/tests/browser/fixtures/rm-livefloor-final.html?role=server`);
      await page.waitForSelector('html[data-ready="true"]', {state: 'attached'});
      await page.locator('.lfx-panel [data-lfx-welcome]').tap(); await page.locator('[data-lfx-guests="2"]').tap();
      const labels = await page.locator('.lfx-opt-t').allTextContents();
      assert.ok(labels.length && labels.every(l => /^T[1-8]$/.test(l)), `rang A : ${labels}`);
      await ctx.close(); results.push('fiche + droits');
    }
    console.log(`RM-LIVEFLOOR-UX-FINAL navigateur : ${results.length} scénarios OK\n - ` + results.join('\n - '));
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();
