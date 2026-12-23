'use strict';
// RM-ADD-CLIENT-UX — montage réel de ui/add-client/ dans Chromium avec un adaptateur fictif.
// Lancer : node tests/browser/rm-add-client-ux.cjs   (captures si BROWSER_ARTIFACTS est défini)
const fs = require('node:fs'); const path = require('node:path'); const http = require('node:http');
const assert = require('node:assert/strict'); const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'); const out = process.env.BROWSER_ARTIFACTS;

const HOST = `<!doctype html><html lang="fr" data-theme="__THEME__"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/add-client/add-client.css">
<style>body{margin:0;background:var(--rmds-canvas)}main{max-width:1180px;margin:0 auto;padding:16px}</style></head>
<body><main id="host"></main><script type="module">
import { mountAddClient } from '/ui/add-client/add-client-view.mjs';
// Données fictives : places et affluence inventées pour le test uniquement.
const FREE = { '19:00': 30, '19:15': 22, '19:30': 9, '19:45': 0, '20:00': 14, '20:15': 7, '20:30': 18, '20:45': 24, '21:00': 26, '21:15': 28, '21:30': 30, '21:45': 12 };
window.__calls = { evaluate: 0, submit: [] };
const adapter = {
  services: () => [{ key: 'lunch', label: 'Déjeuner', enabled: true }, { key: 'dinner', label: 'Dîner', enabled: true }],
  slotTimes: (date, service) => service === 'dinner' ? Object.keys(FREE) : ['12:00', '12:15', '12:30', '12:45', '13:00'],
  async evaluateSlots({ guests, times }) {
    window.__calls.evaluate++;
    await new Promise(r => setTimeout(r, 30));
    return times.map(time => { const free = FREE[time] ?? 20; return { time, state: free < guests ? 'full' : 'available', limited: free >= guests && free < guests + 4, rush: time === '20:30' || time === '12:30' }; });
  },
  async suggestTable({ guests }) { return { label: guests <= 2 ? 'Table 4 · 2 places' : guests <= 4 ? 'Table 6 · 4 places' : 'Table 9 · 6 places' }; },
  mentions: { available: false, reason: 'Mentions client (VIP, habitué, occasion) non enregistrables : contrat serveur en attente d’activation.' },
  async submit(request) { window.__calls.submit.push(request); return { ok: true }; },
};
window.__view = mountAddClient(document.getElementById('host'), { adapter, today: '2026-12-23', initial: { guests: 4 }, onBack() {}, onCancel() {}, onChangeTable() {}, onDone() { window.__done = true; } });
</script></body></html>`;

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/host.html') { res.setHeader('Content-Type', 'text/html'); res.end(HOST.replace('__THEME__', url.searchParams.get('theme') === 'dark' ? 'dark' : 'light')); return; }
  const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(root + path.sep) || file.includes(path.sep + '.git')) { res.writeHead(404); res.end(); return; }
  fs.readFile(file, (err, data) => { if (err) { res.writeHead(404); res.end(); return; } res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); res.end(data); });
});

const VIEWS = [['telephone', { width: 390, height: 844 }, true], ['tablette', { width: 820, height: 1180 }, true], ['pc', { width: 1440, height: 900 }, false]];
let passed = 0;
(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    for (const [name, viewport, touch] of VIEWS) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: name === 'telephone', colorScheme: theme, reducedMotion: 'reduce' });
      await context.route('**/*', route => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
      const page = await context.newPage(); const errors = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(base + '/host.html?theme=' + theme);
      await page.locator('.rmac-slot[data-tone]').first().waitFor();
      await page.waitForFunction(() => !document.querySelector('.rmac-slots[aria-busy="true"]'));

      // Ordre de saisie et états des créneaux (4 couverts).
      const steps = await page.locator('h2.rmac-step, .rmac-info-toggle .rmac-step').evaluateAll(n => n.map(e => e.firstChild.textContent.trim()));
      assert.deepEqual(steps.filter(t => /^\d ·|Combien/.test(t)), ['1 · Qui', '2 · Quand', 'Combien', '3 · Créneau', '4 · Pour le service']);
      const full = page.locator('.rmac-slot[data-value="19:45"]');
      if (name !== 'telephone' || await full.count()) { assert.equal(await full.isDisabled(), true); assert.match(await full.innerText(), /Complet/); }
      assert.match(await page.locator('.rmac-slot[data-value="20:15"]').innerText(), /Limité/);

      // Créneau en affluence : une seule alerte avant le bouton, résolue en un geste.
      await page.locator('.rmac-slot[data-value="20:30"]').click();
      const alert = page.locator('.rmac-alert');
      await alert.waitFor();
      assert.equal(await page.locator('.rmac-alert').count(), 1);
      assert.match(await alert.innerText(), /Beaucoup d’arrivées vers 20:30/);
      const alertBox = await alert.boundingBox(), submitBox = await page.locator('.rmac-submit').boundingBox();
      assert.ok(alertBox.y < submitBox.y, 'alert above the submit button');
      await alert.getByRole('button', { name: 'Proposer 20:45 au client' }).click();
      await page.waitForFunction(() => !document.querySelector('.rmac-alert'));
      assert.equal(await page.locator('.rmac-slot[data-value="20:45"]').getAttribute('aria-pressed'), 'true');
      await page.locator('.rmac-table').getByText('Table 6 · 4 places').waitFor();

      // Couverts : recalcul et heure remise à zéro.
      const evaluations = await page.evaluate(() => window.__calls.evaluate);
      await page.getByRole('button', { name: '6 couverts' }).click();
      await page.waitForFunction(n => window.__calls.evaluate > n && !document.querySelector('.rmac-slots[aria-busy="true"]'), evaluations);
      assert.equal(await page.locator('.rmac-slot[aria-pressed="true"]').count(), 0);
      assert.match(await page.locator('.rmac-compact strong, .rmac-rows').first().innerText(), /6 couverts/);

      // Téléphone : 9 créneaux puis « Voir 3 autres horaires ».
      if (name === 'telephone') {
        assert.equal(await page.locator('.rmac-slot').count(), 9);
        await page.getByRole('button', { name: 'Voir 3 autres horaires' }).click();
        assert.equal(await page.locator('.rmac-slot').count(), 12);
      } else assert.equal(await page.locator('.rmac-slot').count(), 12);

      // Pour le service : replié sauf sur PC ; mentions affichées mais non enregistrables ici.
      const toggle = page.locator('.rmac-info-toggle');
      if (name === 'pc') assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      else { assert.equal(await toggle.getAttribute('aria-expanded'), 'false'); await toggle.click(); }
      await page.locator('textarea[name="allergies"]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.lfx-mentions [data-mention-flag="vip"]').isDisabled(), true);
      assert.match(await page.locator('.lfx-hint--warn').innerText(), /en attente d’activation/);

      // Validation : la chambre manque → message et focus ; puis envoi sans table ni mention.
      await page.locator('.rmac-slot[data-value="21:00"]').click();
      await page.locator('textarea[name="allergies"]').fill('Arachides');
      await page.locator('.rmac-submit').click();
      assert.equal(await page.evaluate(() => document.activeElement?.name), 'room');
      assert.equal(await page.locator('input[name="room"]').getAttribute('aria-invalid'), 'true');
      await page.locator('input[name="room"]').fill('225');
      await page.locator('.rmac-submit').click();
      await page.waitForFunction(() => window.__done === true);
      const sent = await page.evaluate(() => window.__calls.submit.at(-1));
      assert.deepEqual(sent, { kind: 'hotel', name: '', guests: 6, date: '2026-12-23', time: '21:00', notes: '', room: '225', allergies: 'Arachides' });

      // Mise en page : aucun débordement, cibles tactiles ≥ 44 px, thème appliqué.
      const layout = await page.evaluate(() => {
        const small = [...document.querySelectorAll('.rmac button:not([hidden]), .rmac input:not([type="radio"]), .rmac .lfx-occ')]
          .filter(e => e.offsetParent && !e.closest('.rmac-cal'))
          .map(e => [e.getBoundingClientRect().height, e.className || e.name || e.textContent.trim()])
          .filter(([h]) => h < 43.5);
        return { overflow: document.documentElement.scrollWidth - innerWidth, small, bg: getComputedStyle(document.querySelector('.rmac-card')).backgroundColor };
      });
      assert.equal(layout.overflow, 0, 'no horizontal overflow');
      assert.deepEqual(layout.small, [], 'touch targets');
      assert.equal(layout.bg, theme === 'dark' ? 'rgb(18, 38, 31)' : 'rgb(255, 255, 255)');
      assert.deepEqual(errors, []);
      if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `rmac-${name}-${theme}.png`), fullPage: true }); }
      await context.close(); passed++;
      console.log(`PASS ${name} ${theme}`);
    }
    console.log(`rm-add-client-ux browser: ${passed}/${VIEWS.length * 2} passed`);
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();
